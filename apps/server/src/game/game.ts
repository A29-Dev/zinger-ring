import { ANSWER_MAX, type AnswerResult, type GamePhase, type GameView, type RoomSettings, type YouView } from '@zinger/shared';
import { pairKey, pairPlayers, shuffle, type Rng } from './assign';
import { roundMultiplier, scoreMatchup } from './scoring';

export interface Seat {
  id: string;
  name: string;
  isBot: boolean;
  role: 'player' | 'audience';
  online: boolean;
}

export interface GameDeps {
  /** Everyone in the room right now (players and audience). */
  seats: () => Seat[];
  /** Called after every state change so the room can broadcast. */
  onChange: () => void;
  prompts: { take: (n: number) => string[] };
  safetyAnswer: () => string;
  rng?: Rng;
  now?: () => number;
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
    this.enter('roundIntro', TIMINGS.roundIntroMs);
  }

  private enter(phase: GamePhase, ms: number | null) {
    this.clearTimer();
    this.phase = phase;
    this.deadline = ms === null ? null : this.now() + ms;
    if (ms !== null && !this.stopped) this.timer = setTimeout(() => this.advance(), ms);
    this.deps.onChange();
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
        if (this.totalRounds !== 'unlimited' && this.round >= this.totalRounds) return this.enter('gameOver', null);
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
    const voters = this.eligibleVoters(m);
    if (voters.length > 0 && voters.every((v) => m.votes.has(v.id))) this.advance();
    else this.deps.onChange();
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
    };
  }
}
