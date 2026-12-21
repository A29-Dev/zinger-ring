import { NAME_MAX, NAME_MIN } from './constants';

// Small built-in block list for names. Claude moderation is added in Phase 5.
// Matched against a "squashed" form (lowercase letters only, common leetspeak undone).
const BLOCKED = [
  'nigg', 'fag', 'retard', 'tranny', 'kike', 'spic', 'chink', 'coon', 'paki',
  'rape', 'nazi', 'hitler', 'cunt', 'pedo', 'molest',
];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i' };

export function squash(s: string): string {
  return s
    .toLowerCase()
    .split('')
    .map((c) => LEET[c] ?? c)
    .join('')
    .replace(/[^a-z]/g, '');
}

export type NameCheck = { ok: true; name: string } | { ok: false; reason: string };

export function cleanName(raw: string): NameCheck {
  const name = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (name.length < NAME_MIN) return { ok: false, reason: `Name needs at least ${NAME_MIN} characters` };
  if (name.length > NAME_MAX) return { ok: false, reason: `Name can be at most ${NAME_MAX} characters` };
  if (!/^[\p{L}\p{N} _.'!?-]+$/u.test(name)) return { ok: false, reason: 'Letters, numbers and simple punctuation only' };
  const sq = squash(name);
  if (BLOCKED.some((w) => sq.includes(w))) return { ok: false, reason: 'Pick a different name' };
  return { ok: true, name };
}

/**
 * Slurs and hate words for prompts. Adult games allow swearing, so only these are blocked.
 * Matched per word (after undoing leetspeak) so "grape", "spicy" or "raccoon" are fine.
 */
const PROMPT_BLOCKED = [/^nigg/, /^fag(s|got|gots)?$/, /^retard/, /^trann(y|ies)$/, /^kikes?$/, /^spics?$/, /^chinks?$/, /^coons?$/, /^pakis?$/, /^pedo/, /^paedo/, /^molest/, /^hitler/, /^nazi/];

/** True if the text contains a slur or hate word (prompts, answers). */
export function isBlocked(raw: string): boolean {
  return raw
    .split(/\s+/)
    .map(squash)
    .some((w) => PROMPT_BLOCKED.some((re) => re.test(w)));
}
