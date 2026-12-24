/**
 * Players can direct how their answer is read out by putting words in [square brackets]:
 * "[whispers] I live in your walls [shouts] and I pay no rent". Those words are performed, not spoken.
 */
const DIRECTION = /\[([^[\]]{1,40})\]/g;

export interface AnswerPart {
  text: string;
  /** True for the inside of a [bracket]. */
  direction: boolean;
}

/** Split an answer into its words and its directions, for display. */
export function answerParts(raw: string): AnswerPart[] {
  const out: AnswerPart[] = [];
  let at = 0;
  for (const m of raw.matchAll(DIRECTION)) {
    if (m.index > at) out.push({ text: raw.slice(at, m.index), direction: false });
    out.push({ text: m[1].trim(), direction: true });
    at = m.index + m[0].length;
  }
  if (at < raw.length) out.push({ text: raw.slice(at), direction: false });
  return out;
}

export const hasDirections = (raw: string) => answerParts(raw).some((p) => p.direction);

/** Only the words, for a voice that cannot perform directions. */
export function withoutDirections(raw: string): string {
  return raw.replace(DIRECTION, ' ').replace(/\s+/g, ' ').trim();
}
