import { describe, expect, it } from 'vitest';
import { pairKey, pairPlayers } from './assign';

const seeded = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

describe('pairPlayers', () => {
  for (const n of [3, 4, 5, 8, 10]) {
    it(`gives each of ${n} players exactly 2 distinct matchups`, () => {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const pairs = pairPlayers(ids, seeded(n));
      expect(pairs).toHaveLength(n);
      for (const id of ids) expect(pairs.filter((p) => p.includes(id))).toHaveLength(2);
      expect(new Set(pairs.map(([a, b]) => pairKey(a, b))).size).toBe(n);
      for (const [a, b] of pairs) expect(a).not.toBe(b);
    });
  }

  it('avoids repeating earlier pairs when it can', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const first = pairPlayers(ids, seeded(1));
    const avoid = new Set(first.map(([a, b]) => pairKey(a, b)));
    const second = pairPlayers(ids, seeded(2), avoid);
    expect(second.filter(([a, b]) => avoid.has(pairKey(a, b)))).toHaveLength(0);
  });
});
