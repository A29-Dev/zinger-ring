/** Base points for a matchup before the round multiplier. */
export const MATCHUP_POINTS = 1000;
export const SWEEP_BONUS = 250;
/** Safety (auto-filled) answers earn this fraction of their points. */
export const SAFETY_FACTOR = 0.5;

export interface SideTally {
  votes: number; // player votes
  audience: number; // audience votes
  isSafety: boolean;
}

export interface SideScore {
  share: number;
  points: number;
  sweep: boolean;
}

/**
 * Score one head-to-head matchup.
 * The whole audience counts as one extra vote at most, split by how they voted,
 * so a big audience can never outweigh a single player.
 */
export function scoreMatchup(a: SideTally, b: SideTally, multiplier: number): [SideScore, SideScore] {
  const audTotal = a.audience + b.audience;
  const wa = a.votes + (audTotal > 0 ? a.audience / audTotal : 0);
  const wb = b.votes + (audTotal > 0 ? b.audience / audTotal : 0);
  const total = wa + wb;
  if (total === 0) return [{ share: 0, points: 0, sweep: false }, { share: 0, points: 0, sweep: false }];

  const side = (me: SideTally, w: number, other: number): SideScore => {
    const share = w / total;
    const sweep = other === 0 && w > 0 && !me.isSafety;
    let points = MATCHUP_POINTS * multiplier * share + (sweep ? SWEEP_BONUS * multiplier : 0);
    if (me.isSafety) points *= SAFETY_FACTOR;
    return { share, points: Math.round(points), sweep };
  };
  return [side(a, wa, wb), side(b, wb, wa)];
}

/** ×1, ×2, ×3, then it stops rising (for Unlimited mode). */
export function roundMultiplier(round: number): number {
  return Math.min(Math.max(round, 1), 3);
}

/** Bonus (Backwards) round: points per vote received, and a bonus for the most-voted answer. */
export const BONUS_POINTS = { perVote: 500, top: 500 };
/** Final round: each voter has 3 votes; big points per vote and for the top answer. */
export const FINAL_POINTS = { perVote: 600, top: 1000 };

/**
 * Score a round where everyone answered the same prompt and votes went across all answers.
 * The audience together counts as one voter's worth (`voterWeight` votes), split by how they voted.
 * The answer(s) with the most weighted votes get the top bonus (`sweep` marks them).
 */
export function scorePool(
  sides: SideTally[],
  points: { perVote: number; top: number },
  voterWeight: number,
): SideScore[] {
  const audTotal = sides.reduce((n, s) => n + s.audience, 0);
  const w = sides.map((s) => s.votes + (audTotal > 0 ? (voterWeight * s.audience) / audTotal : 0));
  const total = w.reduce((a, b) => a + b, 0);
  const best = Math.max(0, ...w);
  return sides.map((s, i) => {
    const top = best > 0 && w[i] === best;
    let p = points.perVote * w[i] + (top ? points.top : 0);
    if (s.isSafety) p *= SAFETY_FACTOR;
    return { share: total ? w[i] / total : 0, points: Math.round(p), sweep: top };
  });
}
