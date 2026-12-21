import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomSettings } from '@zinger/shared';
import { Game, TIMINGS, type Seat } from './game';

const settings = (o: Partial<RoomSettings> = {}) => RoomSettings.parse({ mainRounds: 2, answerSeconds: 60, voteSeconds: 15, ...o });

function setup(n = 4, o: Partial<RoomSettings> = {}, extra: Seat[] = []) {
  const seats: Seat[] = [
    ...Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, isBot: false, role: 'player' as const, online: true })),
    ...extra,
  ];
  let k = 0;
  const changes = vi.fn();
  const game = new Game(settings(o), {
    seats: () => seats,
    onChange: changes,
    prompts: { take: (c) => Array.from({ length: c }, () => `Prompt ${k++}`) },
    safetyAnswer: () => 'SAFE',
    rng: Math.random,
  });
  return { game, seats, changes };
}

const answerAll = (game: Game, seats: Seat[]) => {
  for (const s of seats.filter((x) => x.role === 'player'))
    for (const p of game.youView(s).prompts) expect(game.submitAnswer(s.id, p.id, `answer from ${s.id}`)).toEqual({ ok: true });
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Game', () => {
  it('runs intro -> writing and gives every player 2 prompts', () => {
    const { game, seats } = setup(4);
    game.start();
    expect(game.phase).toBe('roundIntro');
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    expect(game.phase).toBe('writing');
    for (const s of seats) expect(game.youView(s).prompts).toHaveLength(2);
  });

  it('moves to voting as soon as everyone has answered', () => {
    const { game, seats } = setup(3);
    game.start();
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    answerAll(game, seats);
    expect(game.phase).toBe('voting');
    const v = game.view();
    expect(v.matchup?.answers.map((a) => a.text).every((t) => t.startsWith('answer from'))).toBe(true);
    expect(v.matchup?.results).toBeUndefined(); // authors stay hidden while voting
  });

  it('fills safety answers when time runs out', () => {
    const { game } = setup(3);
    game.start();
    vi.advanceTimersByTime(TIMINGS.roundIntroMs + 60_000 + TIMINGS.graceMs);
    expect(game.phase).toBe('voting');
    expect(game.view().matchup?.answers.map((a) => a.text)).toEqual(['SAFE', 'SAFE']);
  });

  it('rejects answers to prompts that are not yours and outside writing', () => {
    const { game, seats } = setup(3);
    game.start();
    expect(game.submitAnswer('p0', 'r1m0', 'x').ok).toBe(false);
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    const mine = game.youView(seats[0]).prompts.map((p) => p.id);
    const notMine = ['r1m0', 'r1m1', 'r1m2'].find((id) => !mine.includes(id))!;
    expect(game.submitAnswer('p0', notMine, 'x').ok).toBe(false);
    expect(game.submitAnswer('p0', mine[0], '   ').ok).toBe(false);
  });

  it('lets only non-competitors vote, ends early when all have voted, and scores it', () => {
    const { game, seats } = setup(4);
    game.start();
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    answerAll(game, seats);
    const m = game.view().matchup!;
    const competitors = seats.filter((s) => game.youView(s).inMatchup).map((s) => s.id);
    expect(competitors).toHaveLength(2);
    const voters = seats.filter((s) => !competitors.includes(s.id));
    for (const c of competitors) expect(game.canVote(c)).toBe(false);
    for (const v of voters) game.vote(v.id, m.answers[0].id);
    expect(game.phase).toBe('reveal');
    const r = game.view().matchup!.results!;
    expect(r[0]).toMatchObject({ votes: 2, sweep: true, points: 1250 });
    expect(r[1]).toMatchObject({ votes: 0, points: 0 });
    expect(game.scores.get(r[0].playerId)).toBe(1250);
  });

  it('counts the audience as at most one vote', () => {
    const audience: Seat[] = Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, name: `A${i}`, isBot: false, role: 'audience' as const, online: true }));
    const { game, seats } = setup(3, {}, audience);
    game.start();
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    answerAll(game, seats);
    const m = game.view().matchup!;
    for (const a of audience) game.vote(a.id, m.answers[1].id);
    const voter = seats.find((s) => s.role === 'player' && game.canVote(s.id))!;
    game.vote(voter.id, m.answers[0].id);
    const r = game.view().matchup!.results!;
    expect(r[0].points).toBe(500);
    expect(r[1].points).toBe(500);
    expect(r[1].audienceVotes).toBe(5);
  });

  it('plays all matchups and rounds, then ends; round 2 is worth double', () => {
    const { game, seats } = setup(3, { mainRounds: 2, bonusRound: false, finalRound: false });
    game.start();
    for (let round = 1; round <= 2; round++) {
      vi.advanceTimersByTime(TIMINGS.roundIntroMs);
      expect(game.view().multiplier).toBe(round);
      answerAll(game, seats);
      for (let i = 0; i < 3; i++) {
        expect(game.phase).toBe('voting');
        const m = game.view().matchup!;
        for (const s of seats) if (game.canVote(s.id)) game.vote(s.id, m.answers[0].id);
        expect(game.phase).toBe('reveal');
        vi.advanceTimersByTime(TIMINGS.revealMs);
      }
      expect(game.phase).toBe('scores');
      vi.advanceTimersByTime(TIMINGS.scoresMs);
    }
    expect(game.phase).toBe('gameOver');
    const total = [...game.scores.values()].reduce((a, b) => a + b, 0);
    // 3 sweeps at x1 (1250 each) + 3 sweeps at x2 (2500 each)
    expect(total).toBe(3 * 1250 + 3 * 2500);
  });

  it('host skip ends the current phase', () => {
    const { game } = setup(3);
    game.start();
    game.skip();
    expect(game.phase).toBe('writing');
    game.skip();
    expect(game.phase).toBe('voting');
  });
});
