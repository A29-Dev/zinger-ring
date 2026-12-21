import { ANSWER_MAX, HOT_SEAT_MAX, type AnswerResult, type GamePhase, type GameView, type HotSeatKind, type HotSeatView, type RoomSettings, type YouView } from '@zinger/shared';
import { pairKey, pairPlayers, shuffle, type Rng } from './assign';
import { roundMultiplier, scoreMatchup } from './scoring';

export interface Seat {
  id: string;
  name: string;
  isBot: boolean;
  role: 'player' | 'audience';
  online: boolean;
}

/** Things worth saving, emitted as they happen (persistence listens). */
export type GameRecord =
  | { kind: 'round'; round: number; matchups: { key: string; idx: number; prompt: string; players: [string, string] }[] }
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
  players: [string, string];
  order: [string, string];
  answers: [string, Answer][];
  votes: [string, string][];
  audienceVotes: [string, string][];
  results?: AnswerResult[];
}

export interface GameSnapshot {
  v: 1;
  phase: GamePhase;
  round: number;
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
  prompts: { take: (n: number) => string[] };
  safetyAnswer: () => string;
  rng?: Rng;
  now?: () => number;
  /** Someone in the hot seat answered (or ran out of time: text null). */
  onHotSeatAnswer?: (playerId: string, text: string | null) => void;
}

export const TIMINGS = {
  roundIntroMs: 4500,
  revealMs: 7500,
  scoresMs: 8000,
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
  players: [string, string];
  /** Display order of the two answers, as player ids. */
  order: [string, string];
  answers: Map<string, Answer>;
  /** voter id -> player id they voted for */
  votes: Map<string, string>;
  audienceVotes: Map<string, string>;
  results?: AnswerResult[];
}

export class Game {
  phase: GamePhase = 'roundIntro';
  round = 0;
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
    this.startRound();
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
    const ms = this.allVoted() ? 1200 : (tailMs ?? this.pendingMs);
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

  get matchupCount() {
    return this.matchups.length;
  }

  get currentIndex() {
    return this.matchIdx;
  }

  /** Host "skip": end the current phase now. */
  skip() {
    if (this.phase === 'gameOver') return;
    this.advance();
  }

  private players(): Seat[] {
    return this.deps.seats().filter((s) => s.role === 'player');
  }

  private get totalRounds() {
    return this.settings.mainRounds;
  }

  private startRound() {
    this.round += 1;
    this.roundGains = new Map();
    const ids = this.players().map((p) => p.id);
    for (const id of ids) if (!this.scores.has(id)) this.scores.set(id, 0);
    const pairs = pairPlayers(ids, this.rng, this.pastPairs);
    const prompts = this.deps.prompts.take(pairs.length);
    this.matchups = pairs.map((players, i) => {
      this.pastPairs.add(pairKey(...players));
      return {
        id: `r${this.round}m${i}`,
        prompt: prompts[i],
        players,
        order: shuffle(players, this.rng) as [string, string],
        answers: new Map(),
        votes: new Map(),
        audienceVotes: new Map(),
      };
    });
    this.matchIdx = -1;
    this.deps.record?.({
      kind: 'round',
      round: this.round,
      matchups: this.matchups.map((m, idx) => ({ key: m.id, idx, prompt: m.prompt, players: m.players })),
    });
    this.enter('roundIntro', TIMINGS.roundIntroMs);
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
      case 'roundIntro':
        return this.enter('writing', this.settings.answerSeconds * 1000 + TIMINGS.graceMs);
      case 'writing':
        this.fillSafetyAnswers();
        return this.nextMatchup();
      case 'voting':
        this.tally();
        return this.enter('reveal', TIMINGS.revealMs);
      case 'reveal':
        return this.nextMatchup();
      case 'scores':
        if (this.totalRounds !== 'unlimited' && this.round >= this.totalRounds) {
          this.deps.record?.({ kind: 'gameOver', scores: Object.fromEntries(this.scores) });
          return this.enter('gameOver', null);
        }
        return this.startRound();
      case 'gameOver':
        return;
    }
  }

  private nextMatchup() {
    this.matchIdx += 1;
    if (this.matchIdx >= this.matchups.length) return this.enter('scores', TIMINGS.scoresMs);
    this.enter('voting', this.settings.voteSeconds * 1000);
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

  private allAnswered() {
    return this.matchups.every((m) => m.players.every((p) => m.answers.has(p)));
  }

  private fillSafetyAnswers() {
    for (const m of this.matchups)
      for (const p of m.players) if (!m.answers.has(p)) m.answers.set(p, { text: this.deps.safetyAnswer(), isSafety: true });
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

  /** Seated players not in the matchup who can still act (online or bots). */
  private eligibleVoters(m: Matchup): Seat[] {
    return this.players().filter((s) => !m.players.includes(s.id) && (s.online || s.isBot));
  }

  canVote(seatId: string): boolean {
    const m = this.current();
    if (this.phase !== 'voting' || !m) return false;
    if (m.players.includes(seatId)) return false;
    return this.deps.seats().some((s) => s.id === seatId);
  }

  vote(seatId: string, answerId: string) {
    const m = this.current();
    if (!m || !this.canVote(seatId)) return;
    const idx = m.order.findIndex((_, i) => `${m.id}a${i}` === answerId);
    if (idx < 0) return;
    const seat = this.deps.seats().find((s) => s.id === seatId)!;
    const target = m.order[idx];
    if (seat.role === 'audience') m.audienceVotes.set(seatId, target);
    else m.votes.set(seatId, target);
    // While the MC is reading, keep collecting votes; voting closes once they finish.
    if (this.allVoted() && !this.held) this.advance();
    else this.deps.onChange();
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
    const count = (map: Map<string, string>, p: string) => [...map.values()].filter((t) => t === p).length;
    const [a, b] = m.order;
    const side = (p: string) => ({ votes: count(m.votes, p), audience: count(m.audienceVotes, p), isSafety: m.answers.get(p)!.isSafety });
    const sa = side(a);
    const sb = side(b);
    const [ra, rb] = scoreMatchup(sa, sb, roundMultiplier(this.round));
    m.results = [
      { answerId: `${m.id}a0`, playerId: a, votes: sa.votes, audienceVotes: sa.audience, isSafety: sa.isSafety, ...ra },
      { answerId: `${m.id}a1`, playerId: b, votes: sb.votes, audienceVotes: sb.audience, isSafety: sb.isSafety, ...rb },
    ];
    for (const r of m.results) {
      this.scores.set(r.playerId, (this.scores.get(r.playerId) ?? 0) + r.points);
      this.roundGains.set(r.playerId, (this.roundGains.get(r.playerId) ?? 0) + r.points);
    }
    this.deps.record?.({
      kind: 'result',
      round: this.round,
      key: m.id,
      votes: [
        ...[...m.votes].map(([voterId, targetId]) => ({ voterId, targetId, isAudience: false })),
        ...[...m.audienceVotes].map(([voterId, targetId]) => ({ voterId, targetId, isAudience: true })),
      ],
      results: m.results,
      totals: Object.fromEntries(this.scores),
    });
  }

  // ---------- save / resume ----------

  toSnapshot(): GameSnapshot {
    return {
      v: 1,
      phase: this.phase,
      round: this.round,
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
    snap.scores.forEach(([k, v]) => g.scores.set(k, v));
    g.roundGains = new Map(snap.roundGains);
    g.matchups = snap.matchups.map((m) => ({
      ...m,
      answers: new Map(m.answers),
      votes: new Map(m.votes),
      audienceVotes: new Map(m.audienceVotes),
    }));
    g.matchIdx = snap.matchIdx;
    g.pastPairs = new Set(snap.pastPairs);
    const ms = snap.remainingMs === null ? null : Math.max(snap.remainingMs, RESUME_MIN_MS[snap.phase] ?? 2000);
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
      totalRounds: this.totalRounds,
      multiplier: roundMultiplier(this.round),
      deadline: this.deadline,
      serverNow: this.now(),
      submitted,
      answersNeeded: 2,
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
    let votedFor: string | null = null;
    if (voting) {
      const target = m.votes.get(seat.id) ?? m.audienceVotes.get(seat.id);
      if (target) votedFor = `${m.id}a${m.order.indexOf(target)}`;
    }
    return {
      playerId: seat.id,
      role: seat.role,
      prompts:
        this.phase === 'writing' && seat.role === 'player'
          ? this.promptsFor(seat.id).map((x) => ({ id: x.id, text: x.prompt, answered: x.answers.has(seat.id) }))
          : [],
      canVote: this.canVote(seat.id),
      votedFor,
      inMatchup: !!(voting && m.players.includes(seat.id)),
      hotSeat:
        this.hotSeat && this.hotSeat.playerId === seat.id && !this.hotSeat.answered
          ? { kind: this.hotSeat.kind, question: this.hotSeat.question, deadline: this.hotSeat.deadline }
          : null,
    };
  }
}
