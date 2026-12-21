import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomSettings } from '@zinger/shared';
import { Game, TIMINGS, type GameRecord, type Seat } from './game';

const settings = (o: Partial<RoomSettings> = {}) => RoomSettings.parse({ mainRounds: 1, answerSeconds: 60, voteSeconds: 15, ...o });

function setup(n = 4, o: Partial<RoomSettings> = {}, extra: Seat[] = []) {
  const seats: Seat[] = [
    ...Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, isBot: false, role: 'player' as const, online: true })),
    ...extra,
  ];
  let k = 0;
  const records: GameRecord[] = [];
  const game = new Game(settings(o), {
    seats: () => seats,
    onChange: () => {},
    record: (r) => records.push(r),
    prompts: { take: (c) => Array.from({ length: c }, () => `Prompt ${k++}`), takeBackwards: () => 'Forty-seven wet geese' },
    safetyAnswer: () => 'SAFE',
  });
  return { game, seats, records };
}

const players = (seats: Seat[]) => seats.filter((s) => s.role === 'player');
const answerAll = (game: Game, seats: Seat[]) => {
  for (const s of players(seats)) for (const p of game.youView(s).prompts) game.submitAnswer(s.id, p.id, `from ${s.id}`);
};

/** Play a main round to its scores screen, everyone voting for the first answer. */
function playMain(game: Game, seats: Seat[]) {
  vi.advanceTimersByTime(TIMINGS.roundIntroMs);
  answerAll(game, seats);
  while (game.phase === 'voting') {
    const m = game.view().matchup!;
    for (const s of seats) if (game.canVote(s.id)) game.vote(s.id, m.answers[0].id);
    vi.advanceTimersByTime(TIMINGS.revealMs);
  }
  expect(game.phase).toBe('scores');
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('bonus and final rounds', () => {
  it('runs main -> bonus -> final -> game over, with everyone on one prompt in bonus and final', () => {
    const { game, seats, records } = setup(4);
    game.start();
    playMain(game, seats);
    vi.advanceTimersByTime(TIMINGS.scoresMs);

    // Bonus: one answer each, to the same "answer" prompt.
    expect(game.view().roundKind).toBe('bonus');
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    for (const s of seats) expect(game.youView(s).prompts).toEqual([expect.objectContaining({ text: 'Forty-seven wet geese' })]);
    answerAll(game, seats);
    expect(game.phase).toBe('voting');
    const bonus = game.view().matchup!;
    expect(bonus.answers).toHaveLength(4);
    // Nobody can vote for their own answer.
    const own = game.youView(seats[0]).ownAnswerId!;
    game.vote('p0', own);
    expect(game.youView(seats[0]).votes).toEqual([]);
    // Everyone votes for p0's answer (p0 votes for someone else).
    for (const s of seats) {
      const target = s.id === 'p0' ? bonus.answers.find((a) => a.id !== own)!.id : own;
      game.vote(s.id, target);
    }
    expect(game.phase).toBe('reveal');
    const r = game.view().matchup!.results!;
    const p0 = r.find((x) => x.playerId === 'p0')!;
    expect(p0.votes).toBe(3);
    expect(p0.points).toBe(3 * 500 + 500); // 3 votes + top answer bonus
    vi.advanceTimersByTime(TIMINGS.poolRevealMs);
    expect(game.phase).toBe('scores');
    vi.advanceTimersByTime(TIMINGS.scoresMs);

    // Final: 3 votes each, at most 2 on one answer.
    expect(game.view().roundKind).toBe('final');
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    answerAll(game, seats);
    const fin = game.view().matchup!;
    expect(game.view().votesPerVoter).toBe(3);
    const others = (id: string) => fin.answers.filter((a) => a.id !== game.youView(seats.find((s) => s.id === id)!).ownAnswerId);
    expect(game.voteMany('p0', [others('p0')[0].id, others('p0')[0].id, others('p0')[0].id])).toMatchObject({ ok: false });
    for (const s of seats) {
      const o = others(s.id);
      expect(game.voteMany(s.id, [o[0].id, o[0].id, o[1].id])).toEqual({ ok: true });
    }
    expect(game.phase).toBe('reveal');
    vi.advanceTimersByTime(TIMINGS.poolRevealMs);
    expect(game.phase).toBe('gameOver');
    expect(records.filter((x) => x.kind === 'round').map((x) => (x as { roundKind: string }).roundKind)).toEqual(['main', 'bonus', 'final']);
    expect(records.at(-1)?.kind).toBe('gameOver');
  });

  it('skips the bonus and final when they are switched off', () => {
    const { game, seats } = setup(3, { bonusRound: false, finalRound: false });
    game.start();
    playMain(game, seats);
    vi.advanceTimersByTime(TIMINGS.scoresMs);
    expect(game.phase).toBe('gameOver');
  });

  it('counts the audience as one voter in the bonus', () => {
    const aud = Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, name: `A${i}`, isBot: false, role: 'audience' as const, online: true }));
    const { game, seats } = setup(3, { mainRounds: 1 }, aud);
    game.start();
    playMain(game, seats);
    vi.advanceTimersByTime(TIMINGS.scoresMs);
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    answerAll(game, seats);
    const m = game.view().matchup!;
    for (const a of aud) game.vote(a.id, m.answers[0].id);
    game.skip();
    const r = game.view().matchup!.results!.find((x) => x.answerId === m.answers[0].id)!;
    expect(r.audienceVotes).toBe(5);
    expect(r.points).toBe(500 + 500); // whole audience = one vote's worth, and it tops the round
  });
});

describe('Unlimited mode', () => {
  it('waits for the host after each round, then plays another or goes to the finale', () => {
    const { game, seats } = setup(3, { mainRounds: 'unlimited', bonusRound: false });
    game.start();
    playMain(game, seats);
    expect(game.view().awaitingHost).toBe(true);
    expect(game.view().deadline).toBeNull();
    vi.advanceTimersByTime(600_000);
    expect(game.phase).toBe('scores'); // it never moves on by itself
    game.skip();
    expect(game.phase).toBe('scores'); // skip does nothing while the host must choose
    game.decide('anotherRound');
    expect(game.view().mainRound).toBe(2);
    playMain(game, seats);
    expect(game.view().multiplier).toBe(2);
    game.decide('toFinale');
    expect(game.view().roundKind).toBe('final');
  });

  it('does not let the MC hold start a timer on the host’s choice', () => {
    const { game, seats } = setup(3, { mainRounds: 'unlimited' });
    game.start();
    playMain(game, seats);
    const t = game.hold(10_000);
    game.release(t, 2500);
    vi.advanceTimersByTime(60_000);
    expect(game.phase).toBe('scores');
    expect(game.view().awaitingHost).toBe(true);
  });
});

describe('clean exits', () => {
  it('end after this round: finishes the round, skips the bonus, plays the final', () => {
    const { game, seats } = setup(3, { mainRounds: 3 });
    game.start();
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    game.setEndAfterRound(true);
    expect(game.view().endAfterRound).toBe(true);
    expect(game.phase).toBe('writing'); // the current round carries on
    answerAll(game, seats);
    while (game.phase === 'voting') {
      game.skip();
      vi.advanceTimersByTime(TIMINGS.revealMs);
    }
    vi.advanceTimersByTime(TIMINGS.scoresMs);
    expect(game.view().roundKind).toBe('final');
    expect(game.view().mainRound).toBe(1);
  });

  it('end after this round during the Unlimited choice goes straight to the final', () => {
    const { game, seats } = setup(3, { mainRounds: 'unlimited' });
    game.start();
    playMain(game, seats);
    game.setEndAfterRound(true);
    expect(game.view().roundKind).toBe('final');
  });

  it('skip to final drops the rest of the round; end now ends the game', () => {
    const { game, seats, records } = setup(3, { mainRounds: 3 });
    game.start();
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    answerAll(game, seats);
    expect(game.phase).toBe('voting');
    game.skipToFinal();
    expect(game.view().roundKind).toBe('final');
    expect(game.phase).toBe('roundIntro');
    game.endNow();
    expect(game.phase).toBe('gameOver');
    expect(records.at(-1)).toMatchObject({ kind: 'gameOver' });
  });

  it('saves and restores the round kind and Unlimited choice', () => {
    const { game, seats } = setup(3, { mainRounds: 'unlimited' });
    game.start();
    playMain(game, seats);
    const snap = JSON.parse(JSON.stringify(game.toSnapshot()));
    game.stop();
    const g2 = Game.restore(settings({ mainRounds: 'unlimited' }), {
      seats: () => seats,
      onChange: () => {},
      prompts: { take: (c) => Array.from({ length: c }, () => 'P') },
      safetyAnswer: () => 'SAFE',
    }, snap);
    expect(g2.view().awaitingHost).toBe(true);
    expect(g2.view().deadline).toBeNull();
    g2.decide('anotherRound');
    expect(g2.view().mainRound).toBe(2);
  });
});
