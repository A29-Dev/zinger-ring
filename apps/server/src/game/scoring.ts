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
