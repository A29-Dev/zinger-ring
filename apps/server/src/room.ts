import { createHash, randomInt, randomUUID } from 'node:crypto';
import { failsWordList, PROMPT_MAX, PROMPT_MIN, PROMPTS_EACH, type Avatar, type Cue, type Role, type RoomSettings, type RoomState } from '@zinger/shared';
import { BOT_ANSWERS, BOT_NAMES, SAFETY_ANSWERS } from './content/answers';
import { PromptDeck } from './content/prompts';
import { BotDriver } from './game/bots';
import { Game, type GameRecord, type Seat } from './game/game';
import type { Assistant, ThemePack } from './ai/assistant';
import { Director } from './show/director';
import type { Voicebox } from './show/tts';
import type { Writer } from './show/writer';
import { WriteQueue, type LibraryPrompt, type PlayerRow, type RoomPrompt, type RoomSnapshot, type Store } from './store';

/** Most prompts one player can add to a game (lobby + prompt writing). */
export const PROMPTS_PER_PLAYER_MAX = 20;

/** The live MC's services, shared by every room. */
export interface ShowServices {
  voice: Voicebox;
  writer: Writer;
}

export const hashDevice = (token: string) => createHash('sha256').update(token).digest('hex');

const pick = <T>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];
const BOT_COLORS = ['#ff5d73', '#ffb347', '#5be37d', '#4cc9f0', '#7b6cff', '#f15bb5'];
const BOT_SHAPES = ['blob', 'spike', 'square', 'star'];

export interface Player {
  id: string;
  /** sha256 of the phone's device token; the raw token is never kept. */
  deviceHash: string;
  name: string;
  avatar: Avatar;
  role: Role;
  socketId: string | null;
  joinedAt: number;
  isBot: boolean;
}

export type JoinResult =
  | { ok: true; player: Player; rejoined: boolean }
  | { ok: false; error: string };

export class Room {
  readonly players = new Map<string, Player>(); // by player id
  phase: RoomState['phase'] = 'lobby';
  hostSocketId: string | null = null;
  lastActivity = Date.now();
  game: Game | null = null;
  gameId: string | null = null;
  private deck: PromptDeck | null = null;
  private bots = new BotDriver(() => pick(BOT_ANSWERS));
  private queue: WriteQueue;
  director: Director | null = null;
  /** Set by the socket layer: sends a cue to this room's host. */
  onCue: (cue: Cue) => void = () => {};
  onFlush: () => void = () => {};
  show: ShowServices | null = null;
  /** Prompts players wrote for this game (lobby + write-your-own), dealt before anything else. */
  roomPrompts: RoomPrompt[] = [];
  /** The group's saved prompts (the Custom pack); null until loaded. */
  library: LibraryPrompt[] | null = null;
  private botPromptTimers: ReturnType<typeof setTimeout>[] = [];
  /** Claude backstage: fresh prompts, safety answers, moderation. Set by the socket layer. */
  ai: Assistant | null = null;
  private forging = false;
  /** Themed games: what Claude made, and whether it is ready to play. */
  theme: ThemePack | null = null;
  themeStatus: 'loading' | 'ready' | 'failed' = 'loading';
  /** Claude's safety answers by prompt, used up one at a time. */
  private safety = new Map<string, string[]>();

  constructor(
    readonly code: string,
    public settings: RoomSettings,
    readonly joinUrl: string,
    /** Called whenever anything players can see has changed. */
    private onChange: (room: Room) => void = () => {},
    private store: Store | null = null,
  ) {
    this.queue = new WriteQueue(code);
    void this.loadLibrary();
  }

  /** Load the group's saved prompts (shown as a count in the lobby, dealt by the Custom pack). */
  async loadLibrary() {
    if (!this.store) return;
    try {
      this.library = await this.store.listPrompts();
      if (this.settings.promptPack === 'custom') this.deck?.setLibrary(this.library);
      this.onChange(this);
    } catch (e) {
      console.warn(`[${this.code}] could not load the prompt library:`, (e as Error).message);
    }
  }

  /** Prompts this player has written for this game. */
  promptsBy(playerId: string) {
    return this.roomPrompts.filter((p) => p.authorId === playerId).length;
  }

  /** A player adds a prompt: any time in the lobby, or while everyone writes theirs (write-your-own). */
  addPrompt(playerId: string, raw: string): { ok: true; mine: number } | { ok: false; error: string } {
    const me = this.players.get(playerId);
    if (!me) return { ok: false, error: 'Join the room first' };
    const writing = this.game?.phase === 'promptWriting' && me.role === 'player';
    if (this.phase !== 'lobby' && !writing) return { ok: false, error: 'Prompts can be added in the lobby' };
    const text = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
    if (text.length < PROMPT_MIN) return { ok: false, error: `At least ${PROMPT_MIN} characters` };
    if (text.length > PROMPT_MAX) return { ok: false, error: `At most ${PROMPT_MAX} characters` };
    if (failsWordList(text, this.settings.rating)) return { ok: false, error: 'Try a different prompt' };
    if (this.promptsBy(playerId) >= PROMPTS_PER_PLAYER_MAX) return { ok: false, error: `That's ${PROMPTS_PER_PLAYER_MAX} — plenty!` };
    if (this.roomPrompts.some((p) => p.text.toLowerCase() === text.toLowerCase())) return { ok: false, error: 'Someone already wrote that one' };
    this.touch();
    this.storePrompt({ text, authorId: me.id, authorName: me.name }, !me.isBot);
    if (writing && this.seated().every((p) => this.promptsBy(p.id) >= PROMPTS_EACH)) this.game!.promptsReady();
    this.changed();
    return { ok: true, mine: this.promptsBy(playerId) };
  }

  private storePrompt(p: RoomPrompt, save: boolean) {
    this.roomPrompts.push(p);
    this.deck?.addRoomPrompts([p]);
    // Human prompts join the group's library (the Custom pack) straight away, so an abandoned game still keeps them.
    if (save && this.store) {
      const row = { text: p.text, authorName: p.authorName, rating: this.settings.rating, roomCode: this.code, gameId: this.gameId };
      this.store.addPrompts([row]).then(
        () => this.library && !this.library.some((l) => l.text.toLowerCase() === p.text.toLowerCase()) && this.library.push({ text: p.text, authorName: p.authorName, rating: row.rating }),
        (e) => console.warn(`[${this.code}] could not save a prompt:`, (e as Error).message),
      );
    }
  }

  // ---------- Claude backstage ----------

  /** Lobby opened: get this game's material ready while people join. */
  prepare() {
    if (this.settings.theme) return this.prepareTheme();
    return this.forgePrompts(12);
  }

  /** A themed game waits in the lobby until its first prompts are written, so round one is always on theme. */
  private async prepareTheme() {
    const { theme, rating } = this.settings;
    const pack = this.ai?.enabled ? this.ai.themePack(theme, rating).catch(() => null) : Promise.resolve(null);
    void pack.then((p) => {
      if (!p) return;
      const { title, tagline } = p.look;
      const ok = (t: string) => !failsWordList(t, rating);
      this.theme = {
        ...p,
        look: { ...p.look, title: title && ok(title) ? title : theme, tagline: ok(tagline) ? tagline : '' },
        backwards: p.backwards.filter(ok),
      };
      this.deck?.setBackwards(this.theme.backwards);
      this.changed();
    });
    // One prompt each for round one, plus a couple spare.
    const need = Math.max(12, this.settings.maxPlayers + 2);
    const got = (await this.forgePrompts(need)) || (await this.forgePrompts(need));
    await pack; // the look and the MC's angle should be there from the first line too
    this.themeStatus = got ? 'ready' : 'failed';
    this.changed();
  }

  /** Ask Claude for fresh prompts in the background; they are dealt when they arrive. Resolves to how many. */
  async forgePrompts(count: number): Promise<number> {
    if (!this.ai?.enabled || this.forging || this.settings.promptPack === 'writeYourOwn' || count <= 0) return 0;
    this.forging = true;
    const players = this.phase === 'lobby' ? [] : this.seated().filter((p) => !p.isBot).map((p) => p.name);
    const avoid = [...(this.deck?.usedPrompts() ?? []), ...this.pendingFresh.map((f) => f.toLowerCase())];
    return this.ai
      .freshPrompts({ rating: this.settings.rating, count, players, avoid, theme: this.settings.theme || undefined })
      .then((out) => {
        if (!out) return 0;
        const ok = out.prompts
          .map((t) => t.replace(/\s+/g, ' ').trim())
          .filter((t) => t.length >= 8 && t.length <= PROMPT_MAX && !failsWordList(t, this.settings.rating));
        if (this.deck) this.deck.addFresh(ok);
        else this.pendingFresh.push(...ok);
        if (process.env.SHOW_DEBUG) console.log(`[${this.code}] ${ok.length} fresh prompts (${out.theme})`);
        return ok.length;
      })
      .catch(() => 0)
      .finally(() => (this.forging = false));
  }
  /** Fresh prompts that arrived before the game (and its deck) existed. */
  private pendingFresh: string[] = [];

  /** While players write, Claude writes this round's safety answers, so nobody waits at the deadline. */
  private prepareSafety() {
    const g = this.game;
    if (!this.ai?.enabled || !g) return;
    const prompts = Array.from({ length: g.matchupCount }, (_, i) => g.matchupDetail(i)!.prompt).filter((p) => !this.safety.has(p));
    if (!prompts.length) return;
    void this.ai.safetyAnswers(prompts, this.settings.rating).then((out) =>
      out?.forEach((pair, i) => {
        const ok = pair.map((a) => a.trim().slice(0, 80)).filter((t) => t && !failsWordList(t, this.settings.rating));
        if (ok.length) this.safety.set(prompts[i], [...new Set(ok)]);
      }),
    );
  }

  private safetyFor(prompt?: string) {
    return (prompt && this.safety.get(prompt)?.shift()) || pick(SAFETY_ANSWERS);
  }

  private onGamePhase() {
    const g = this.game;
    if (!g) return;
    if (g.phase === 'writing') this.prepareSafety();
    // During voting, top up fresh prompts for the rounds still to come.
    if (g.phase === 'voting' && g.kind === 'main' && (this.deck?.freshLeft() ?? 0) < this.seated().length + 1) {
      void this.forgePrompts(this.seated().length * 2 + 2);
    }
  }

  /** A player's answer goes in exactly as typed: answers are never checked or censored (the host can still hide one). */
  submitAnswer(playerId: string, promptId: string, raw: string): { ok: true } | { ok: false; error: string } {
    if (!this.game) return { ok: false, error: 'Not now' };
    return this.game.submitAnswer(playerId, promptId, raw);
  }

  /** Write-your-own: bots write their prompts (borrowed from the bank) over a few seconds. */
  private botsWritePrompts() {
    const bots = this.seated().filter((p) => p.isBot);
    const ideas = this.deck?.sample(bots.length * PROMPTS_EACH) ?? [];
    bots.forEach((b, i) => {
      for (let k = 0; k < PROMPTS_EACH; k++) {
        const text = ideas[i * PROMPTS_EACH + k];
        if (!text) continue;
        this.botPromptTimers.push(setTimeout(() => this.addPrompt(b.id, text), 1500 + Math.random() * 6000 + k * 900));
      }
    });
  }

  /** Save the current state and wait for every queued write (shutdown). */
  async saveNow() {
    this.director?.stop();
    this.game?.stop();
    this.bots.stop();
    this.saveSnapshot();
    await this.queue.flush();
  }

  /** Waits for queued database writes (tests, shutdown). */
  flushWrites() {
    return this.queue.flush();
  }

  private playerRows(): PlayerRow[] {
    return [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      role: p.role,
      isBot: p.isBot,
      deviceHash: p.deviceHash,
      joinedAt: p.joinedAt,
    }));
  }

  snapshot(): RoomSnapshot | null {
    if (!this.game) return null;
    return {
      v: 1,
      code: this.code,
      joinUrl: this.joinUrl,
      settings: this.settings,
      players: this.playerRows(),
      usedPrompts: this.deck?.usedPrompts() ?? [],
      roomPrompts: this.roomPrompts,
      theme: this.theme,
      game: this.game.toSnapshot(),
    };
  }

  private write(name: string, job: (store: Store, gameId: string) => Promise<void>) {
    const store = this.store;
    const id = this.gameId;
    if (store && id) this.queue.push(name, () => job(store, id));
  }

  private saveSnapshot() {
    const snap = this.snapshot();
    if (!snap) return;
    const players = this.playerRows();
    this.write('players', (st, id) => st.upsertPlayers(id, players));
    this.write('snapshot', (st, id) => st.saveSnapshot(id, { phase: snap.game.phase, round: snap.game.round, snapshot: snap }));
  }

  private onRecord(r: GameRecord) {
    switch (r.kind) {
      case 'round':
        return this.write('matchups', (st, id) => st.insertMatchups(id, r.round, r.matchups.map((m) => ({ ...m, kind: r.roundKind }))));
      case 'answers':
        return this.write('answers', (st, id) => st.insertAnswers(id, r.answers));
      case 'result':
        this.write('votes', (st, id) => st.insertVotes(id, r.key, r.votes));
        return this.write('scores', (st, id) =>
          st.insertScoreEvents(
            id,
            r.results.map((x) => ({
              playerId: x.playerId,
              round: r.round,
              key: r.key,
              points: x.points,
              reason: x.sweep ? 'sweep' : x.isSafety ? 'safety' : 'matchup',
              totalAfter: r.totals[x.playerId] ?? 0,
            })),
          ),
        );
      case 'gameOver': {
        const ranked = Object.entries(r.scores).sort((a, b) => b[1] - a[1]);
        const standings = ranked.map(([playerId, score], i) => ({ playerId, score, rank: i + 1 }));
        const winnerName = ranked[0] ? this.players.get(ranked[0][0])?.name ?? null : null;
        // The final snapshot is saved by onPhase right after this.
        return this.write('finish', (st, id) => st.finishGame(id, { winnerName, standings }));
      }
    }
  }

  private gameDeps() {
    return {
      seats: () => this.seats(),
      onChange: () => this.changed(),
      onPhase: () => {
        this.saveSnapshot();
        this.director?.onPhase();
        this.onGamePhase();
      },
      onHotSeatAnswer: (id: string, text: string | null) => this.director?.onHotSeatAnswer(id, text),
      record: (r: GameRecord) => this.onRecord(r),
      prompts: this.deck!,
      promptsToWrite: (id: string) => Math.max(0, PROMPTS_EACH - this.promptsBy(id)),
      safetyAnswer: (prompt?: string) => this.safetyFor(prompt),
    };
  }

  /** Rebuild a room and its running game from a saved snapshot. */
  static restore(
    gameId: string,
    snap: RoomSnapshot,
    onChange: (room: Room) => void,
    store: Store | null,
    show: ShowServices | null = null,
  ): Room {
    const room = new Room(snap.code, snap.settings, snap.joinUrl, onChange, store);
    room.show = show;
    room.theme = snap.theme ?? null;
    room.themeStatus = 'ready';
    room.makeDirector();
    room.phase = 'playing';
    room.gameId = gameId;
    for (const p of snap.players) room.players.set(p.id, { ...p, socketId: null });
    room.deck = new PromptDeck(snap.settings.rating, Math.random, snap.usedPrompts, snap.settings.promptPack);
    room.roomPrompts = snap.roomPrompts ?? [];
    room.deck.addRoomPrompts(room.roomPrompts);
    if (room.library) room.deck.setLibrary(room.library);
    room.deck.setBackwards(room.theme?.backwards ?? []);
    room.game = Game.restore(snap.settings, room.gameDeps(), snap.game);
    room.changed(); // let bots act on the restored phase
    return room;
  }

  seats(): Seat[] {
    return [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      isBot: p.isBot,
      role: p.role,
      online: p.isBot || p.socketId !== null,
    }));
  }

  addBots(count: number): number {
    let added = 0;
    for (let i = 0; i < count; i++) {
      if (this.phase !== 'lobby' || this.seated().length >= this.settings.maxPlayers) break;
      const taken = new Set([...this.players.values()].map((p) => p.name));
      const name = BOT_NAMES.find((n) => !taken.has(n)) ?? `Bot${this.players.size + 1}`;
      const id = randomUUID();
      this.players.set(id, {
        id,
        deviceHash: hashDevice(`bot:${id}`),
        name,
        avatar: { preset: pick(BOT_SHAPES), color: pick(BOT_COLORS) },
        role: 'player',
        socketId: null,
        joinedAt: Date.now() + i,
        isBot: true,
      });
      added++;
    }
    return added;
  }

  startGame(): boolean {
    if (this.phase !== 'lobby' || this.seated().length < 3) return false;
    if (this.settings.theme && this.themeStatus === 'loading') return false;
    this.phase = 'playing';
    this.touch();
    this.gameId = randomUUID();
    const seed = randomInt(2 ** 31);
    const players = this.playerRows();
    this.write('create', (st, id) => st.createGame({ id, roomCode: this.code, settings: this.settings, seed }));
    this.write('players', (st, id) => st.upsertPlayers(id, players));
    this.deck = new PromptDeck(this.settings.rating, Math.random, [], this.settings.promptPack);
    this.deck.addRoomPrompts(this.roomPrompts);
    if (this.settings.promptPack === 'custom' && this.library) this.deck.setLibrary(this.library);
    this.deck.addFresh(this.pendingFresh.splice(0));
    this.deck.setBackwards(this.theme?.backwards ?? []);
    this.makeDirector();
    this.game = new Game(this.settings, this.gameDeps());
    this.game.start();
    // Prompts written for these players, for the rounds after the first.
    const rounds = this.settings.mainRounds === 'unlimited' ? 2 : this.settings.mainRounds;
    void this.forgePrompts(Math.min(40, this.seated().length * Math.max(1, rounds - 1) + 2));
    if (this.game.phase === 'promptWriting') {
      this.botsWritePrompts();
      // Lobby prompts may already cover everyone.
      if (this.seated().every((p) => this.promptsBy(p.id) >= PROMPTS_EACH)) this.game.promptsReady();
    }
    return true;
  }

  private makeDirector() {
    this.director?.stop();
    this.director =
      this.show && this.settings.narrator
        ? new Director(
            {
              game: () => this.game,
              settings: () => this.settings,
              seats: () => this.seats(),
              emit: (cue) => this.onCue(cue),
              flush: () => this.onFlush(),
              hostOnline: () => this.hostSocketId !== null,
              theme: () => (this.settings.theme ? { name: this.settings.theme, notes: this.theme?.narrator ?? '' } : null),
            },
            this.show.voice,
            this.show.writer,
          )
        : null;
  }

  /** Let bots react, then tell the room. */
  changed() {
    if (this.game) {
      this.bots.update(
        this.game,
        this.seats().filter((s) => s.isBot),
        this.settings.answerSeconds,
      );
      this.director?.warmReads();
    }
    this.onChange(this);
  }

  close(reason: 'abandoned' | null = null) {
    if (reason && this.game && this.game.phase !== 'gameOver') this.write('abandon', (st, id) => st.setStatus(id, 'abandoned'));
    this.director?.stop();
    this.game?.stop();
    this.bots.stop();
    this.botPromptTimers.forEach(clearTimeout);
  }

  touch() {
    this.lastActivity = Date.now();
  }

  /** Seated players in join order (audience excluded). */
  seated(): Player[] {
    return [...this.players.values()].filter((p) => p.role === 'player').sort((a, b) => a.joinedAt - b.joinedAt);
  }

  vip(): Player | undefined {
    return this.seated().find((p) => !p.isBot);
  }

  findByDevice(token: string): Player | undefined {
    const h = hashDevice(token);
    for (const p of this.players.values()) if (p.deviceHash === h) return p;
    return undefined;
  }

  findBySocket(socketId: string): Player | undefined {
    for (const p of this.players.values()) if (p.socketId === socketId) return p;
    return undefined;
  }

  join(input: { name: string; avatar: Avatar; deviceToken: string; socketId: string }): JoinResult {
    this.touch();
    const existing = this.findByDevice(input.deviceToken);
    if (existing) {
      existing.socketId = input.socketId;
      // Allow renaming/re-avatar only while in the lobby.
      if (this.phase === 'lobby') {
        existing.name = input.name;
        existing.avatar = input.avatar;
      }
      return { ok: true, player: existing, rejoined: true };
    }

    const nameTaken = [...this.players.values()].some((p) => p.name.toLowerCase() === input.name.toLowerCase());
    if (nameTaken) return { ok: false, error: 'Someone already has that name' };

    const full = this.seated().length >= this.settings.maxPlayers;
    const role: Role = this.phase === 'lobby' && !full ? 'player' : 'audience';
    if (role === 'audience' && !this.settings.audience) {
      return { ok: false, error: this.phase === 'lobby' ? 'The room is full' : 'The game has already started' };
    }

    const player: Player = {
      id: randomUUID(),
      deviceHash: hashDevice(input.deviceToken),
      name: input.name,
      avatar: input.avatar,
      role,
      socketId: input.socketId,
      joinedAt: Date.now(),
      isBot: false,
    };
    this.players.set(player.id, player);
    return { ok: true, player, rejoined: false };
  }

  kick(playerId: string): Player | undefined {
    const p = this.players.get(playerId);
    if (p) this.players.delete(playerId);
    return p;
  }

  disconnect(socketId: string) {
    const p = this.findBySocket(socketId);
    if (p) p.socketId = null;
    if (this.hostSocketId === socketId) this.hostSocketId = null;
  }

  toState(): RoomState {
    const vip = this.vip();
    return {
      code: this.code,
      phase: this.phase,
      settings: this.settings,
      players: this.seated().map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        isVip: p.id === vip?.id,
        isBot: p.isBot,
        connected: p.isBot || p.socketId !== null,
      })),
      audienceCount: [...this.players.values()].filter((p) => p.role === 'audience').length,
      hostConnected: this.hostSocketId !== null,
      joinUrl: this.joinUrl,
      promptCounts: Object.fromEntries(this.seated().map((p) => [p.id, this.promptsBy(p.id)])),
      libraryCount: this.library ? this.library.filter((l) => this.settings.rating === 'adult' || l.rating === 'family').length : null,
      theme: this.settings.theme ? { name: this.settings.theme, status: this.themeStatus, look: this.theme?.look ?? null } : null,
      game: this.game?.view() ?? null,
    };
  }
}
