import { answerParts, withoutDirections } from '@zinger/shared';
import { CAST, MC } from './voices';
import type { ReadPick } from './writer';

/** ElevenLabs takes at most this many different voices in one dialogue. */
const MAX_VOICES = 10;

export interface Speech {
  text: string;
  voice_id: string;
}

/** A tag the expressive model will perform: plain words only. */
const tag = (s: string) => {
  const words = s.toLowerCase().replace(/[^\p{L}\p{N}' -]/gu, ' ').replace(/\s+/g, ' ').trim();
  return words ? `[${words}]` : '';
};

/** One answer, ready to perform. The player's own [directions] win over the delivery we picked. */
export function performAnswer(answer: string, pick: ReadPick | null): Speech {
  const parts = answerParts(answer);
  const directed = parts.some((p) => p.direction);
  const said = parts.map((p) => (p.direction ? tag(p.text) : p.text.trim())).filter(Boolean).join(' ');
  const who = pick ? CAST[pick.voice] : null;
  // An accent survives the player's directions; a mood ("whispers") would fight them.
  const own = who?.tag && (!directed || who.tag.includes('accent')) ? tag(who.tag) : '';
  const delivery = !directed && pick?.delivery ? tag(pick.delivery.slice(0, 40)) : '';
  const lead = [...new Set([own, delivery])].filter((t) => t && !said.includes(t)).join(' ');
  // Nothing but directions ("[screams]"): give the voice a beat to perform them in.
  const text = withoutDirections(answer) ? said : `${said} ...`;
  return { text: lead ? `${lead} ${text}` : text, voice_id: who?.voiceId ?? MC.voiceId };
}

/** The whole read-out: the MC does the prompt, then each answer gets its own voice. */
export function readScript(kind: 'main' | 'bonus' | 'final', prompt: string, answers: string[], picks: ReadPick[] | null): Speech[] {
  const mc = (text: string): Speech => ({ text, voice_id: MC.voiceId });
  const out: Speech[] = [mc(kind === 'bonus' ? `The answer was: ${prompt}. And your questions were...` : `${prompt}...`)];
  const voices = new Set([MC.voiceId]);
  answers.forEach((a, i) => {
    const s = performAnswer(a, picks?.[i] ?? null);
    if (!voices.has(s.voice_id) && voices.size >= MAX_VOICES) s.voice_id = [...voices][1 + (i % (MAX_VOICES - 1))];
    voices.add(s.voice_id);
    if (kind === 'main' && i > 0) out.push(mc('or...'));
    out.push(s);
  });
  if (kind === 'final') out.push(mc('Three votes each. Spend them wisely.'));
  return out;
}

/** The same thing in the MC's voice alone, for when the actors are late. */
export function plainRead(kind: 'main' | 'bonus' | 'final', prompt: string, answers: string[]): string {
  const said = answers.map((a) => withoutDirections(a) || answerParts(a).map((p) => p.text).join(' '));
  return kind === 'bonus'
    ? `The answer was: ${prompt}. And your questions were... ${said.join(' ... ')}`
    : kind === 'final'
      ? `${prompt} ... ${said.join(' ... ')}. Three votes each. Spend them wisely.`
      : `${prompt} ... ${said.join(' ... or ... ')}`;
}
