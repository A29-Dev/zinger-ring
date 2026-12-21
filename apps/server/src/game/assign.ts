export type Rng = () => number;

export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Pair players for a main round: each player gets exactly 2 prompts and every prompt
 * goes to exactly 2 players. Players sit in a shuffled ring and face both neighbours,
 * so n players give n matchups with no pair repeated (n >= 3).
 * `avoid` lists pairs from earlier rounds; we retry a few shuffles to keep rivals fresh.
 */
export function pairPlayers(ids: readonly string[], rng: Rng, avoid: ReadonlySet<string> = new Set()): [string, string][] {
  if (ids.length < 3) throw new Error('Need at least 3 players');
  const key = (a: string, b: string) => [a, b].sort().join('|');
  let best: [string, string][] = [];
  let bestClash = Infinity;
  for (let attempt = 0; attempt < 20; attempt++) {
    const ring = shuffle(ids, rng);
    const pairs = ring.map((id, i) => [id, ring[(i + 1) % ring.length]] as [string, string]);
    const clash = pairs.filter(([a, b]) => avoid.has(key(a, b))).length;
    if (clash < bestClash) {
      best = pairs;
      bestClash = clash;
      if (clash === 0) break;
    }
  }
  // Mix the matchup order so a player's two matchups aren't always back to back.
  return shuffle(best, rng);
}

export const pairKey = (a: string, b: string) => [a, b].sort().join('|');
