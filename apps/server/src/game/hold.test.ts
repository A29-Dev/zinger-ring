import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomSettings } from '@zinger/shared';
import { Game, TIMINGS, type Seat } from './game';

const seats: Seat[] = Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, isBot: false, role: 'player' as const, online: true }));
function setup(onHotSeatAnswer = vi.fn()) {
  const game = new Game(RoomSettings.parse({ mainRounds: 2, answerSeconds: 60, voteSeconds: 15 }), {
    seats: () => seats,
    onChange: () => {},
    prompts: { take: (c) => Array.from({ length: c }, (_, i) => `Prompt ${i}`) },
    safetyAnswer: () => 'SAFE',
    onHotSeatAnswer,
  });
  return { game, onHotSeatAnswer };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('MC hold', () => {
  it('pauses the phase until released, then runs the tail', () => {
    const { game } = setup();
    game.start();
    const t = game.hold(20_000);
    expect(game.view().held).toBe(true);
    expect(game.view().deadline).toBeNull();
    vi.advanceTimersByTime(TIMINGS.roundIntroMs * 2);
    expect(game.phase).toBe('roundIntro');
    game.release(t, 500);
    expect(game.view().held).toBe(false);
    vi.advanceTimersByTime(500);
    expect(game.phase).toBe('writing');
  });

  it('extendHold gives a long improv scene all the time it needs', () => {
    const { game } = setup();
    game.start();
    const t = game.hold(60_000);
    vi.advanceTimersByTime(50_000);
    game.extendHold(t, 90_000); // the scene starts late and runs long
    vi.advanceTimersByTime(80_000); // well past the original cap
    expect(game.phase).toBe('roundIntro');
    expect(game.view().held).toBe(true);
    game.extendHold(t + 1, 1); // a stale token does nothing
    vi.advanceTimersByTime(5);
    expect(game.view().held).toBe(true);
    game.release(t, 100);
    vi.advanceTimersByTime(100);
    expect(game.phase).toBe('writing');
  });

  it('releases by itself at the cap so a lost host cannot freeze the game', () => {
    const { game } = setup();
    game.start();
    game.hold(3000);
    vi.advanceTimersByTime(3000 + TIMINGS.roundIntroMs);
    expect(game.phase).toBe('writing');
  });

  it('ignores a stale token from an earlier phase', () => {
    const { game } = setup();
    game.start();
    const old = game.hold(20_000);
    game.skip(); // -> writing, hold cleared
    const fresh = game.hold(20_000);
    game.release(old, 0);
    expect(game.isHeld(fresh)).toBe(true);
  });

  it('runs the full phase time when released without a tail', () => {
    const { game } = setup();
    game.start();
    game.skip(); // writing
    for (const s of seats) for (const p of game.youView(s).prompts) game.submitAnswer(s.id, p.id, 'x');
    expect(game.phase).toBe('voting');
    const t = game.hold(20_000);
    vi.advanceTimersByTime(10_000);
    game.release(t);
    vi.advanceTimersByTime(14_000);
    expect(game.phase).toBe('voting');
    vi.advanceTimersByTime(1000);
    expect(game.phase).toBe('reveal');
  });
});

describe('hot seat', () => {
  it('shows the question only to that player and reports the answer', () => {
    const { game, onHotSeatAnswer } = setup();
    game.start();
    game.askHotSeat('p1', 'word', 'One word for your love life', 20_000);
    expect(game.youView(seats[1]).hotSeat?.question).toBe('One word for your love life');
    expect(game.youView(seats[0]).hotSeat).toBeNull();
    expect(game.answerHotSeat('p0', 'nope')).toEqual({ ok: false, error: 'Too late!' });
    expect(game.answerHotSeat('p1', '  moist  ')).toEqual({ ok: true });
    expect(onHotSeatAnswer).toHaveBeenCalledWith('p1', 'moist');
    expect(game.view().hotSeat).toMatchObject({ answered: true, answer: 'moist' });
    expect(game.youView(seats[1]).hotSeat).toBeNull();
  });

  it('reports null when time runs out', () => {
    const { game, onHotSeatAnswer } = setup();
    game.start();
    game.hold(60_000); // the director holds the phase while someone is on the spot
    game.askHotSeat('p2', 'opinion', 'Thoughts on pineapple pizza?', 5000);
    vi.advanceTimersByTime(5000 + TIMINGS.graceMs);
    expect(onHotSeatAnswer).toHaveBeenCalledWith('p2', null);
  });
});

describe('voting while the MC reads', () => {
  it('keeps collecting votes during a hold and closes soon after release', () => {
    const { game } = setup();
    game.start();
    game.skip();
    for (const s of seats) for (const p of game.youView(s).prompts) game.submitAnswer(s.id, p.id, 'x');
    const t = game.hold(20_000);
    const m = game.view().matchup!;
    for (const s of seats) if (game.canVote(s.id)) game.vote(s.id, m.answers[0].id);
    expect(game.phase).toBe('voting');
    game.release(t);
    vi.advanceTimersByTime(1200);
    expect(game.phase).toBe('reveal');
  });
});
