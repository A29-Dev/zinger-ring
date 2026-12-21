import { describe, expect, it } from 'vitest';
import { roundMultiplier, scoreMatchup } from './scoring';

const t = (votes: number, audience = 0, isSafety = false) => ({ votes, audience, isSafety });

describe('scoreMatchup', () => {
  it('splits points by vote share', () => {
    const [a, b] = scoreMatchup(t(3), t(1), 1);
    expect(a.points).toBe(750);
    expect(b.points).toBe(250);
    expect(a.sweep || b.sweep).toBe(false);
  });

  it('gives a sweep bonus for all the votes', () => {
    const [a, b] = scoreMatchup(t(4), t(0), 2);
    expect(a).toEqual({ share: 1, points: 2000 + 500, sweep: true });
    expect(b.points).toBe(0);
  });

  it('caps the whole audience at one vote', () => {
    // 1 player vote for A, 100 audience votes for B -> B gets 1 vote's worth.
    const [a, b] = scoreMatchup(t(1, 0), t(0, 100), 1);
    expect(a.points).toBe(500);
    expect(b.points).toBe(500);
  });

  it('halves safety answers and never gives them a sweep', () => {
    const [a] = scoreMatchup(t(2, 0, true), t(0), 1);
    expect(a.sweep).toBe(false);
    expect(a.points).toBe(500);
  });

  it('gives nothing when nobody voted', () => {
    expect(scoreMatchup(t(0), t(0), 3).map((s) => s.points)).toEqual([0, 0]);
  });
});

describe('roundMultiplier', () => {
  it('rises to x3 and stops', () => {
    expect([1, 2, 3, 4, 9].map(roundMultiplier)).toEqual([1, 2, 3, 3, 3]);
  });
});
