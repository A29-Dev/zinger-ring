import {
  ANSWER_MAX,
  FINAL_MAX_PER_ANSWER,
  FINAL_VOTES,
  HOT_SEAT_MAX,
  type AnswerResult,
  type GamePhase,
  type GameView,
  type HotSeatKind,
  type HotSeatView,
  type RoomSettings,
  type RoundKind,
  type YouView,
} from '@zinger/shared';
import { pairKey, pairPlayers, shuffle, type Rng } from './assign';
import { BONUS_POINTS, FINAL_POINTS, roundMultiplier, scoreMatchup, scorePool } from './scoring';

export interface Seat {
  id: string;
  name: string;
  isBot: boolean;
  role: 'player' | 'audience';
  online: boolean;
}

/** Things worth saving, emitted as they happen (persistence listens). */
export type GameRecord =
  | { kind: 'round'; round: number; roundKind: RoundKind; matchups: { key: string; idx: number; prompt: string; players: string[] }[] }
  | { kind: 'answers'; round: number; answers: { key: string; playerId: string; text: string; isSafety: boolean }[] }
  | {
      kind: 'result';
      round: number;
      key: string;
      votes: { voterId: string; targetId: string; isAudience: boolean }[];
      results: AnswerResult[];
      totals: Record<string, number>;
    }
  | { kind: 'gameOver'; scores: Record<string, number> };

interface MatchupSnapshot {
  id: string;
  prompt: string;
  players: string[];
  order: string[];
  answers: [string, Answer][];
  /** v1 saved one target per voter; v2 saves a list. */
  votes: [string, string | string[]][];
  audienceVotes: [string, string | string[]][];
  results?: AnswerResult[];
}

export interface GameSnapshot {
  v: 1 | 2;
  phase: GamePhase;
  round: number;
  kind?: RoundKind;
  mainRound?: number;
  endAfterRound?: boolean;
  scores: [string, number][];
  roundGains: [string, number][];
  matchups: MatchupSnapshot[];
  matchIdx: number;
  remainingMs: number | null;
  pastPairs: string[];
}

/** After a restore, give people time to reconnect before a timed phase ends. */
const RESUME_MIN_MS: Partial<Record<GamePhase, number>> = { writing: 25_000, voting: 12_000 };

export interface GameDeps {
  /** Everyone in the room right now (players and audience). */
  seats: () => Seat[];
  /** Called after every state change so the room can broadcast. */
  onChange: () => void;
  /** Called on every phase change (after onChange), e.g. to save a snapshot. */
  onPhase?: () => void;
  record?: (r: GameRecord) => void;
  prompts: {
    take: (n: number) => string[];
    takeBackwards?: () => string;
    /** Prompts with who wrote them, so nobody is dealt their own. */
    takeItems?: (n: number) => { text: string; author: string | null; authorId?: string | null }[];
    /** Player-written prompts not dealt yet (write-your-own plays until this is 0). */
    customLeft?: () => number;
  };
  /** Write-your-own: prompts this player still has to write. */
  promptsToWrite?: (playerId: string) => number;
  /** A stock answer for someone who ran out of time (Claude's for this prompt when there is one). */
  safetyAnswer: (prompt?: string) => string;
  rng?: Rng;
  now?: () => number;
  /** Someone in the hot seat answered (or ran out of time: text null). */
  onHotSeatAnswer?: (playerId: string, text: string | null) => void;
}

export const TIMINGS = {
  /** Write-your-own: time to write the prompts before the first round. */
  promptWritingMs: 150_000,
  roundIntroMs: 4500,
  revealMs: 7500,
  scoresMs: 8000,
  /** Bonus/final reveals show every answer, so they stay up longer. */
  poolRevealMs: 11000,
  /** Small grace after the answer timer so last-second submits still land. */
  graceMs: 750,
};

interface Answer {
  text: string;
  isSafety: boolean;
}

interface Matchup {
  id: string;
  prompt: string;
  /** Two players in a main round; everyone in the bonus and final. */
  players: string[];
  /** Display order of the answers, as player ids. */
  order: string[];
  answers: Map<string, Answer>;
  /** voter id -> player ids they voted for (one, or up to 3 in the final) */
  votes: Map<string, string[]>;
  audienceVotes: Map<string, string[]>;
  results?: AnswerResult[];
}

export const HIDDEN_ANSWER = '[answer hidden]';

const asList = (v: string | string[]) => (Array.isArray(v) ? v : [v]);

export class Game {
  phase: GamePhase = 'roundIntro';
  round = 0;
  kind: RoundKind = 'main';
  /** Main rounds started so far. */
  mainRound = 0;
  private endAfterRound = false;
  readonly scores = new Map<string, number>();
  private roundGains = new Map<string, number>();
  private matchups: Matchup[] = [];
  private matchIdx = -1;
  private deadline: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pastPairs = new Set<string>();
  private rng: Rng;
  private now: () => number;
  private stopped = false;
  /** Duration the current phase was entered with, used when a hold ends. */
  private pendingMs: number | null = null;
  private holdToken = 0;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private held = false;
  private hotSeat: HotSeatView | null = null;
  private hotSeatTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private settings: RoomSettings,
    private deps: GameDeps,
  ) {
    this.rng = deps.rng ?? Math.random;
    this.now = deps.now ?? Date.now;
  }

  // ---------- flow ----------

  start() {
    for (const s of this.players()) this.scores.set(s.id, 0);
    if (this.writeYourOwn) {
      this.kind = 'main';
      return this.enter('promptWriting', TIMINGS.promptWritingMs);
    }
    this.startRound();
  }

  /** Write-your-own: everyone has written their prompts, so start now. */
  promptsReady() {
    if (this.phase === 'promptWriting' && !this.held) this.advance();
  }

  private get writeYourOwn() {
    return this.settings.promptPack === 'writeYourOwn';
  }

  stop() {
    this.stopped = true;
    this.clearTimer();
    this.clearHold();
    if (this.hotSeatTimer) clearTimeout(this.hotSeatTimer);
  }

  // ---------- the MC's floor ----------

  /**
   * Pause the current phase's timer while the MC talks. Returns a token for release();
   * the hold ends by itself after capMs so a stuck host can never freeze the game.
   */
  hold(capMs: number): number {
    if (this.stopped) return -1;
    this.clearTimer();
    this.clearHold();
    this.held = true;
    this.deadline = null;
    const token = ++this.holdToken;
    this.holdTimer = setTimeout(() => this.release(token), capMs);
    this.deps.onChange();
    return token;
  }

  /** End a hold. The phase then runs for tailMs, or its full time if not given. Stale tokens do nothing. */
  release(token: number, tailMs?: number) {
    if (!this.held || token !== this.holdToken || this.stopped) return;
    this.clearHold();
    // A phase that waits on the host (Unlimited choice, game over) stays untimed after the MC is done.
    const ms = this.pendingMs === null ? null : this.allVoted() ? 1200 : (tailMs ?? this.pendingMs);
    if (ms !== null) {
      this.deadline = this.now() + ms;
      this.timer = setTimeout(() => this.advance(), ms);
    }
    this.deps.onChange();
  }

  isHeld(token?: number) {
    return this.held && (token === undefined || token === this.holdToken);
  }

  private clearHold() {
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.held = false;
  }

  /** Put a player on the spot; they get ms to answer on their phone. */
  askHotSeat(playerId: string, kind: HotSeatKind, question: string, ms: number) {
    if (this.hotSeatTimer) clearTimeout(this.hotSeatTimer);
    this.hotSeat = { playerId, kind, question, deadline: this.now() + ms, answered: false, answer: null };
    this.hotSeatTimer = setTimeout(() => this.finishHotSeat(playerId, null), ms + TIMINGS.graceMs);
    this.deps.onChange();
  }

  answerHotSeat(playerId: string, raw: string): { ok: true } | { ok: false; error: string } {
    const hs = this.hotSeat;
    if (!hs || hs.playerId !== playerId || hs.answered) return { ok: false, error: 'Too late!' };
    const text = raw.replace(/\s+/g, ' ').trim().slice(0, HOT_SEAT_MAX);
    if (!text) return { ok: false, error: 'Say something!' };
    this.finishHotSeat(playerId, text);
    return { ok: true };
  }

  private finishHotSeat(playerId: string, text: string | null) {
    const hs = this.hotSeat;
    if (!hs || hs.playerId !== playerId || hs.answered) return;
    if (this.hotSeatTimer) clearTimeout(this.hotSeatTimer);
    this.hotSeatTimer = null;
    hs.answered = true;
    hs.answer = text;
    this.deps.onChange();
    this.deps.onHotSeatAnswer?.(playerId, text);
  }

  clearHotSeat() {
    if (this.hotSeatTimer) clearTimeout(this.hotSeatTimer);
    this.hotSeatTimer = null;
    if (this.hotSeat) {
      this.hotSeat = null;
      this.deps.onChange();
    }
  }

  /** What the MC needs to riff on the current matchup (authors included). */
  matchupDetail(index = this.matchIdx) {
    const m = this.matchups[index];
    if (!m) return null;
    return {
      id: m.id,
      index,
      count: this.matchups.length,
      prompt: m.prompt,
      answers: m.order.map((p) => ({ playerId: p, ...(m.answers.get(p) ?? { text: '', isSafety: false }) })),
      results: m.results ?? null,
    };
  }

  matchupIndexOf(matchupId: string) {
    return this.matchups.findIndex((m) => m.id === matchupId);
  }

  get matchupCount() {
    return this.matchups.length;
  }

  get currentIndex() {
    return this.matchIdx;
  }

  /** Host "skip": end the current phase now. Does nothing while the host has a choice to make. */
  skip() {
    if (this.phase === 'gameOver' || this.awaitingHost) return;
    this.advance();
  }

  // ---------- host controls: clean exits and Unlimited mode ----------

  /** Finish the round being played, then go to the final (skipping the bonus). */
  setEndAfterRound(on: boolean) {
    if (this.phase === 'gameOver' || this.kind === 'final') return;
    const choosing = this.awaitingHost;
    this.endAfterRound = on;
    if (on && choosing) return this.afterScores();
    this.deps.onChange();
  }

  /** Drop the rest of this round and go straight to the final. */
  skipToFinal() {
    if (this.phase === 'gameOver' || this.kind === 'final') return;
    this.endAfterRound = false;
    if (this.settings.finalRound) this.startPool('final');
    else this.finish();
  }

  /** Stop here: everything so far is saved and the game ends. */
  endNow() {
    if (this.phase === 'gameOver') return;
    this.finish();
  }

  /** Unlimited mode, scores screen: play another main round, or head to the finale. */
  decide(choice: 'anotherRound' | 'toFinale') {
    if (!this.awaitingHost) return;
    if (choice === 'anotherRound') this.startRound();
    else this.afterMain();
  }

  get awaitingHost() {
    return (
      this.phase === 'scores' &&
      this.kind === 'main' &&
      this.settings.mainRounds === 'unlimited' &&
      !this.writeYourOwn &&
      !this.endAfterRound
    );
  }

  private finish() {
    this.endAfterRound = false;
    this.deps.record?.({ kind: 'gameOver', scores: Object.fromEntries(this.scores) });
    this.enter('gameOver', null);
  }

  /** The main rounds are done: bonus, then final, then the end (each if switched on). */
  private afterMain() {
    if (this.settings.bonusRound) return this.startPool('bonus');
    return this.toFinal();
  }

  private toFinal() {
    if (this.settings.finalRound) return this.startPool('final');
    return this.finish();
  }

  private afterScores() {
    if (this.kind === 'bonus') return this.toFinal();
    if (this.kind === 'final') return this.finish();
    if (this.endAfterRound) {
      this.endAfterRound = false;
      return this.toFinal();
    }
    // Write-your-own plays until every prompt the players wrote has been used.
    if (this.writeYourOwn) return (this.deps.prompts.customLeft?.() ?? 0) > 0 ? this.startRound() : this.afterMain();
    const total = this.settings.mainRounds;
    if (total !== 'unlimited' && this.mainRound >= total) return this.afterMain();
    return this.startRound();
  }

  private players(): Seat[] {
    return this.deps.seats().filter((s) => s.role === 'player');
  }

  private get totalRounds(): number | 'unlimited' {
    if (!this.writeYourOwn) return this.settings.mainRounds;
    // Rounds so far plus enough to use up what is left (one prompt per pair).
    const perRound = Math.max(1, this.players().length) // a ring: one matchup per player;
    const done = this.phase === 'promptWriting' ? 0 : this.mainRound;
    return Math.max(done, done + Math.ceil((this.deps.prompts.customLeft?.() ?? 0) / perRound));
  }

  private startRound() {
    this.round += 1;
    this.mainRound += 1;
    this.kind = 'main';
    this.roundGains = new Map();
    const ids = this.players().map((p) => p.id);
    for (const id of ids) if (!this.scores.has(id)) this.scores.set(id, 0);
    const pairs = pairPlayers(ids, this.rng, this.pastPairs);
    const prompts = this.dealAvoidingAuthors(pairs);
    this.matchups = pairs.map((players, i) => {
      this.pastPairs.add(pairKey(...players));
      return {
        id: `r${this.round}m${i}`,
        prompt: prompts[i],
        players,
        order: shuffle(players, this.rng),
        answers: new Map(),
        votes: new Map(),
        audienceVotes: new Map(),
      };
    });
    this.matchIdx = -1;
    this.recordRound();
    this.enter('roundIntro', TIMINGS.roundIntroMs);
  }

  /** One prompt per pair, swapped around so nobody answers a prompt they wrote (when that is possible). */
  private dealAvoidingAuthors(pairs: string[][]): string[] {
    if (!this.deps.prompts.takeItems) return this.deps.prompts.take(pairs.length);
    const items = this.deps.prompts.takeItems(pairs.length);
    const seats = this.players();
    const authorOf = (it: (typeof items)[number]) =>
      it.authorId ?? (it.author ? seats.find((s) => s.name.toLowerCase() === it.author!.toLowerCase())?.id ?? null : null);
    const clash = (i: number, j: number) => {
      const a = authorOf(items[i]);
      return !!a && pairs[j].includes(a);
    };
    // Few pairs, so a short random search finds an order with the fewest clashes (usually none).
    const clashes = (o: number[]) => o.reduce((n, it, j) => n + (clash(it, j) ? 1 : 0), 0);
    let order = items.map((_, i) => i); // order[j] = item for pair j
    let best = clashes(order);
    for (let t = 0; t < 300 && best > 0; t++) {
      const o = shuffle(order, this.rng);
      const c = clashes(o);
      if (c < best) [order, best] = [o, c];
    }
    return order.map((i) => items[i].text);
  }

  /** Bonus or final: everyone answers one prompt, then votes across all the answers. */
  private startPool(kind: 'bonus' | 'final') {
    this.round += 1;
    this.kind = kind;
    this.roundGains = new Map();
    const ids = this.players().map((p) => p.id);
    for (const id of ids) if (!this.scores.has(id)) this.scores.set(id, 0);
    const prompt =
      kind === 'bonus' && this.deps.prompts.takeBackwards ? this.deps.prompts.takeBackwards() : this.deps.prompts.take(1)[0];
    this.matchups = [
      {
        id: `r${this.round}${kind}`,
        prompt,
        players: ids,
        order: shuffle(ids, this.rng),
        answers: new Map(),
        votes: new Map(),
        audienceVotes: new Map(),
      },
    ];
    this.matchIdx = -1;
    this.recordRound();
    this.enter('roundIntro', TIMINGS.roundIntroMs);
  }

  private recordRound() {
    this.deps.record?.({
      kind: 'round',
      round: this.round,
      roundKind: this.kind,
      matchups: this.matchups.map((m, idx) => ({ key: m.id, idx, prompt: m.prompt, players: m.players })),
    });
  }

  private get multiplier() {
    return this.kind === 'main' ? roundMultiplier(this.mainRound) : 1;
  }

  private voteMs() {
    const base = this.settings.voteSeconds * 1000;
    if (this.kind === 'main') return base;
    const n = this.matchups[0]?.order.length ?? 0;
    return base + n * (this.kind === 'final' ? 3000 : 2000);
  }

  private enter(phase: GamePhase, ms: number | null) {
    this.clearTimer();
    this.clearHold();
    if (this.hotSeatTimer) clearTimeout(this.hotSeatTimer);
    this.hotSeatTimer = null;
    this.hotSeat = null;
    this.pendingMs = ms;
    this.phase = phase;
    this.deadline = ms === null ? null : this.now() + ms;
    if (ms !== null && !this.stopped) this.timer = setTimeout(() => this.advance(), ms);
    this.deps.onChange();
    this.deps.onPhase?.();
  }

  private advance() {
    if (this.stopped) return;
    switch (this.phase) {
      case 'promptWriting':
        return this.startRound();
      case 'roundIntro':
        return this.enter('writing', this.settings.answerSeconds * 1000 + TIMINGS.graceMs);
      case 'writing':
        this.fillSafetyAnswers();
        return this.nextMatchup();
      case 'voting':
        this.tally();
        return this.enter('reveal', this.kind === 'main' ? TIMINGS.revealMs : TIMINGS.poolRevealMs);
      case 'reveal':
        // The final's reveal leads straight to the winner.
        if (this.kind === 'final') return this.finish();
        return this.nextMatchup();
      case 'scores':
        // Unlimited mode: the host chooses (decide); a stray skip or timer means "another round".
        return this.afterScores();
      case 'gameOver':
        return;
    }
  }

  private nextMatchup() {
    this.matchIdx += 1;
    if (this.matchIdx >= this.matchups.length) {
      this.phase = 'scores'; // so awaitingHost reads the phase being entered
      return this.enter('scores', this.awaitingHost ? null : TIMINGS.scoresMs);
    }
    this.enter('voting', this.voteMs());
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  // ---------- writing ----------

  promptsFor(playerId: string): Matchup[] {
    return this.matchups.filter((m) => m.players.includes(playerId));
  }

  submitAnswer(playerId: string, promptId: string, raw: string): { ok: true } | { ok: false; error: string } {
    if (this.phase !== 'writing') return { ok: false, error: 'Answers are closed' };
    const m = this.matchups.find((x) => x.id === promptId);
    if (!m || !m.players.includes(playerId)) return { ok: false, error: 'That prompt is not yours' };
    const text = raw.replace(/\s+/g, ' ').trim().slice(0, ANSWER_MAX);
    if (!text) return { ok: false, error: 'Write something first' };
    m.answers.set(playerId, { text, isSafety: false });
    if (this.allAnswered()) this.advance();
    else this.deps.onChange();
    return { ok: true };
  }

  /**
   * Moderation said no: swap the answer for a safety answer (half points), before anyone sees it.
   * Returns false if it is too late (votes have started on it) or the answer changed since it was checked.
   */
  censorAnswer(matchupId: string, playerId: string, checkedText: string): boolean {
    const m = this.matchups.find((x) => x.id === matchupId);
    const a = m?.answers.get(playerId);
    if (!m || !a || a.isSafety || a.text !== checkedText) return false;
    const idx = this.matchups.indexOf(m);
    const notShownYet = this.phase === 'writing' || ((this.phase === 'voting' || this.phase === 'reveal') && idx > this.matchIdx);
    if (!notShownYet) {
      // Already on screen: hide it instead. Past matchups are left alone.
      return idx === this.matchIdx && (this.phase === 'voting' || this.phase === 'reveal') ? this.hide(m, playerId) : false;
    }
    m.answers.set(playerId, { text: this.deps.safetyAnswer(m.prompt), isSafety: true });
    this.deps.onChange();
    return true;
  }

  /** The host's "hide answer" button: the answer on screen is blanked out and scores like a safety answer. */
  hideAnswer(answerId: string): boolean {
    const m = this.current();
    if (!m || (this.phase !== 'voting' && this.phase !== 'reveal')) return false;
    const i = Number(answerId.slice(m.id.length + 1));
    if (!answerId.startsWith(`${m.id}a`) || !Number.isInteger(i) || !m.order[i]) return false;
    return this.hide(m, m.order[i]);
  }

  private hide(m: Matchup, playerId: string) {
    const a = m.answers.get(playerId);
    if (!a || a.text === HIDDEN_ANSWER) return false;
    m.answers.set(playerId, { text: HIDDEN_ANSWER, isSafety: true });
    this.deps.onChange();
    return true;
  }

  private allAnswered() {
    return this.matchups.every((m) => m.players.every((p) => m.answers.has(p)));
  }

  private fillSafetyAnswers() {
    for (const m of this.matchups)
      for (const p of m.players) if (!m.answers.has(p)) m.answers.set(p, { text: this.deps.safetyAnswer(m.prompt), isSafety: true });
    this.deps.record?.({
      kind: 'answers',
      round: this.round,
      answers: this.matchups.flatMap((m) => m.players.map((p) => ({ key: m.id, playerId: p, ...m.answers.get(p)! }))),
    });
  }

  // ---------- voting ----------

  private current(): Matchup | undefined {
    return this.matchups[this.matchIdx];
  }

  /** Seated players who can still act (online or bots) and may vote here. */
  private eligibleVoters(m: Matchup): Seat[] {
    return this.players().filter((s) => (this.kind !== 'main' || !m.players.includes(s.id)) && (s.online || s.isBot));
  }

  canVote(seatId: string): boolean {
    const m = this.current();
    if (this.phase !== 'voting' || !m) return false;
    if (this.kind === 'main' && m.players.includes(seatId)) return false;
    return this.deps.seats().some((s) => s.id === seatId);
  }

  get votesPerVoter() {
    return this.kind === 'final' ? FINAL_VOTES : 1;
  }

  private targetOf(m: Matchup, answerId: string): string | null {
    const idx = m.order.findIndex((_, i) => `${m.id}a${i}` === answerId);
    return idx < 0 ? null : m.order[idx];
  }

  /** One vote (main and bonus). Voting again changes it. In the final it counts as a single vote. */
  vote(seatId: string, answerId: string) {
    this.voteMany(seatId, [answerId]);
  }

  /** The final: a voter's whole set of votes (up to 3, at most 2 on one answer, never their own). */
  voteMany(seatId: string, answerIds: string[]): { ok: true } | { ok: false; error: string } {
    const m = this.current();
    if (!m || !this.canVote(seatId)) return { ok: false, error: 'Voting is closed' };
    const targets = answerIds.map((a) => this.targetOf(m, a));
    if (!targets.length || targets.some((t) => t === null)) return { ok: false, error: 'Unknown answer' };
    if (targets.includes(seatId)) return { ok: false, error: "You can't vote for yourself" };
    if (targets.length > this.votesPerVoter) return { ok: false, error: `Only ${this.votesPerVoter} vote(s)` };
    const per = new Map<string, number>();
    for (const t of targets as string[]) per.set(t, (per.get(t) ?? 0) + 1);
    if (this.kind === 'final' && [...per.values()].some((n) => n > FINAL_MAX_PER_ANSWER))
      return { ok: false, error: `At most ${FINAL_MAX_PER_ANSWER} votes on one answer` };
    const seat = this.deps.seats().find((s) => s.id === seatId)!;
    (seat.role === 'audience' ? m.audienceVotes : m.votes).set(seatId, targets as string[]);
    // While the MC is reading, keep collecting votes; voting closes once they finish.
    if (this.allVoted() && !this.held) this.advance();
    else this.deps.onChange();
    return { ok: true };
  }

  private allVoted() {
    const m = this.current();
    if (!m || this.phase !== 'voting') return false;
    const voters = this.eligibleVoters(m);
    return voters.length > 0 && voters.every((v) => m.votes.has(v.id));
  }

  private tally() {
    const m = this.current();
    if (!m) return;
    const count = (map: Map<string, string[]>, p: string) => [...map.values()].flat().filter((t) => t === p).length;
    const sides = m.order.map((p) => ({
      votes: count(m.votes, p),
      audience: count(m.audienceVotes, p),
      isSafety: m.answers.get(p)?.isSafety ?? true,
    }));
    const scored =
      this.kind === 'main'
        ? scoreMatchup(sides[0], sides[1], this.multiplier)
        : scorePool(sides, this.kind === 'final' ? FINAL_POINTS : BONUS_POINTS, this.votesPerVoter);
    m.results = m.order.map((p, i) => ({
      answerId: `${m.id}a${i}`,
      playerId: p,
      votes: sides[i].votes,
      audienceVotes: sides[i].audience,
      isSafety: sides[i].isSafety,
      ...scored[i],
    }));
    for (const r of m.results) {
      this.scores.set(r.playerId, (this.scores.get(r.playerId) ?? 0) + r.points);
      this.roundGains.set(r.playerId, (this.roundGains.get(r.playerId) ?? 0) + r.points);
    }
    this.deps.record?.({
      kind: 'result',
      round: this.round,
      key: m.id,
      votes: [
        ...[...m.votes].flatMap(([voterId, ts]) => ts.map((targetId) => ({ voterId, targetId, isAudience: false }))),
        ...[...m.audienceVotes].flatMap(([voterId, ts]) => ts.map((targetId) => ({ voterId, targetId, isAudience: true }))),
      ],
      results: m.results,
      totals: Object.fromEntries(this.scores),
    });
  }

  // ---------- save / resume ----------

  toSnapshot(): GameSnapshot {
    return {
      v: 2,
      phase: this.phase,
      round: this.round,
      kind: this.kind,
      mainRound: this.mainRound,
      endAfterRound: this.endAfterRound,
      scores: [...this.scores],
      roundGains: [...this.roundGains],
      matchups: this.matchups.map((m) => ({
        id: m.id,
        prompt: m.prompt,
        players: m.players,
        order: m.order,
        answers: [...m.answers],
        votes: [...m.votes],
        audienceVotes: [...m.audienceVotes],
        results: m.results,
      })),
      matchIdx: this.matchIdx,
      remainingMs: this.deadline === null ? null : Math.max(0, this.deadline - this.now()),
      pastPairs: [...this.pastPairs],
    };
  }

  /** Rebuild a game from a snapshot and restart its timer (with time to reconnect). */
  static restore(settings: RoomSettings, deps: GameDeps, snap: GameSnapshot): Game {
    const g = new Game(settings, deps);
    g.round = snap.round;
    g.kind = snap.kind ?? 'main';
    g.mainRound = snap.mainRound ?? snap.round;
    g.endAfterRound = snap.endAfterRound ?? false;
    snap.scores.forEach(([k, v]) => g.scores.set(k, v));
    g.roundGains = new Map(snap.roundGains);
    g.matchups = snap.matchups.map((m) => ({
      ...m,
      answers: new Map(m.answers),
      votes: new Map(m.votes.map(([k, v]) => [k, asList(v)])),
      audienceVotes: new Map(m.audienceVotes.map(([k, v]) => [k, asList(v)])),
    }));
    g.matchIdx = snap.matchIdx;
    g.pastPairs = new Set(snap.pastPairs);
    g.phase = snap.phase;
    const ms =
      snap.remainingMs === null
        ? g.awaitingHost || snap.phase === 'gameOver'
          ? null
          : (RESUME_MIN_MS[snap.phase] ?? 2000) // was mid-hold when saved
        : Math.max(snap.remainingMs, RESUME_MIN_MS[snap.phase] ?? 2000);
    g.enter(snap.phase, ms);
    return g;
  }

  // ---------- views ----------

  view(): GameView {
    const m = this.current();
    const showMatchup = m && (this.phase === 'voting' || this.phase === 'reveal');
    const submitted: Record<string, number> = {};
    for (const p of this.players()) submitted[p.id] = this.promptsFor(p.id).filter((x) => x.answers.has(p.id)).length;
    return {
      phase: this.phase,
      round: this.round,
      roundKind: this.kind,
      mainRound: this.mainRound,
      totalRounds: this.totalRounds,
      awaitingHost: this.awaitingHost,
      endAfterRound: this.endAfterRound,
      votesPerVoter: this.votesPerVoter,
      multiplier: this.multiplier,
      deadline: this.deadline,
      serverNow: this.now(),
      submitted,
      answersNeeded: this.kind === 'main' ? 2 : 1,
      matchup: showMatchup
        ? {
            index: this.matchIdx,
            count: this.matchups.length,
            prompt: m.prompt,
            answers: m.order.map((p, i) => ({ id: `${m.id}a${i}`, text: m.answers.get(p)?.text ?? '' })),
            votesIn: m.votes.size + m.audienceVotes.size,
            votersExpected: this.eligibleVoters(m).length,
            results: this.phase === 'reveal' ? m.results : undefined,
          }
        : null,
      scores: Object.fromEntries(this.scores),
      roundGains: Object.fromEntries(this.roundGains),
      held: this.held,
      hotSeat: this.hotSeat ? { ...this.hotSeat } : null,
    };
  }

  youView(seat: Seat): YouView {
    const m = this.current();
    const voting = this.phase === 'voting' && m;
    let votes: string[] = [];
    let ownAnswerId: string | null = null;
    if (voting) {
      const ts = m.votes.get(seat.id) ?? m.audienceVotes.get(seat.id) ?? [];
      votes = ts.map((t) => `${m.id}a${m.order.indexOf(t)}`);
      if (this.kind !== 'main' && m.order.includes(seat.id)) ownAnswerId = `${m.id}a${m.order.indexOf(seat.id)}`;
    }
    const votedFor = votes[0] ?? null;
    return {
      playerId: seat.id,
      role: seat.role,
      prompts:
        this.phase === 'writing' && seat.role === 'player'
          ? this.promptsFor(seat.id).map((x) => ({ id: x.id, text: x.prompt, answered: x.answers.has(seat.id) }))
          : [],
      canVote: this.canVote(seat.id),
      votedFor,
      votes,
      ownAnswerId,
      promptsToWrite: this.phase === 'promptWriting' && seat.role === 'player' ? (this.deps.promptsToWrite?.(seat.id) ?? 0) : 0,
      inMatchup: !!(voting && this.kind === 'main' && m.players.includes(seat.id)),
      hotSeat:
        this.hotSeat && this.hotSeat.playerId === seat.id && !this.hotSeat.answered
          ? { kind: this.hotSeat.kind, question: this.hotSeat.question, deadline: this.hotSeat.deadline }
          : null,
    };
  }
}
