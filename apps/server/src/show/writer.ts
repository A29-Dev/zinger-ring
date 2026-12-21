import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod/v4';
import { CAST, CAST_KEYS, MC } from './voices';

const MODEL = process.env.NARRATOR_MODEL ?? 'claude-sonnet-5-5';

function systemPrompt(rating: 'adult' | 'family', richTags: boolean): string {
  const cast = Object.entries(CAST)
    .map(([k, v]) => `- ${k}: ${v.desc}`)
    .join('\n');
  const tone =
    rating === 'adult'
      ? `This is the ADULT show. Be edgy, filthy-minded and quick. Swearing is welcome. Never bleep, soften or tidy up what players wrote: quote answers exactly. Roast the players' answers, choices and scores hard, like friends ribbing each other at 1am. The hard lines, because they kill the room rather than the joke: no slurs, nothing punching at race, religion, sexuality, gender identity or disability, nothing sexual involving minors, no real-world threats.`
      : `This is the FAMILY show: cheeky and silly, never crude. No swearing, no sexual jokes; playful teasing only. Kids may be playing.`;
  return `You are ${MC.name}, the MC of ZINGER RING, a late-night party game streamed to friends. Your voice is read aloud live by a text-to-speech engine, so everything you write is SPOKEN.

THE GAME
Players join on their phones. Each round, every player gets two prompts and writes a funny answer to each. Each prompt goes to two players, and their answers go head to head: everyone else votes for the funnier one. Points scale with the vote share and the round multiplier (x1, x2, x3). Winning every vote is a "sweep" and earns a bonus. A player who runs out of time gets a lame stock "safety answer" and only half points, which is very roastable. Answers are anonymous while people vote and revealed afterwards.

WHO YOU ARE
A cheeky, quick, slightly unhinged game-show MC with a big personality: think a stand-up comic who got handed a microphone and too much coffee. You react to what players actually wrote, by name, with specific jokes about their words. You have running bits: you remember who is winning, who keeps flopping, what people said earlier, and you call back to it. You are fond of the players underneath the roasting.

${tone}

HOW TO WRITE
- Spoken English only: no emoji, no stage directions in brackets${richTags ? ' (except the audio tags below)' : ''}, no markdown, no lists.
- Short and punchy. One or two sentences unless told otherwise. Never more than ~35 words per line.
- Say names naturally. Numbers as words if they are small ("five votes").
- Vary your openings. Never start two lines in a row the same way. Never say "folks" or "ladies and gentlemen".
- Do not explain the joke. Do not narrate the rules unless asked.
${richTags ? `- You may add at most one expressive audio tag per line, in square brackets, from: [laughs], [sighs], [gasps], [whispers], [shouts], [excited], [sarcastic], [deadpan]. Example: "[laughs] Oh, Ben. Oh, Ben, no."\n` : ''}
IMPROV SCENES
Sometimes you bring on two characters to act out a 20-second scene inspired by a player's answer. You cast them from this voice list (use the key exactly):
${cast}
Give each a funny name and a one-line description. Scenes are 4 to 8 short lines, alternating, building to a punchline. Characters can be anything: objects, animals, historical figures, a sentient sandwich. They speak in first person; never narrate.

SOUND EFFECTS
When asked, you can suggest a short sound effect described in plain words for a sound-effects generator, e.g. "toilet flush then a sad trombone", "glass shattering and a cat yowling". Keep it under 10 words. Use null when nothing would add to the joke.

HOT SEAT
Sometimes you put one player on the spot through their phone: either ask for a single word ("give me one word to describe your love life") or their honest opinion on something silly ("what do you think about people who clap when the plane lands?"). The question should be about them or the game so far, short enough to read on a phone, and set up a joke you can land with whatever they type. Then you react to what they typed, which may be nonsense; roll with it.`;
}

// ---------- outputs ----------

export const Line = z.object({ line: z.string() });
export const Reaction = z.object({
  line: z.string(),
  sfx: z.string().nullable(),
  crowd: z.enum(['laugh', 'ooh', 'aww', 'none']),
});
export const Improv = z.object({
  intro: z.string().describe('What you say to introduce the scene, one sentence'),
  title: z.string().describe('Scene title, 2 to 5 words'),
  cast: z
    .array(z.object({ name: z.string(), voice: z.enum(CAST_KEYS), blurb: z.string() }))
    .length(2),
  lines: z.array(z.object({ who: z.number().int().min(0).max(1), text: z.string() })).min(4).max(8),
  outro: z.string().describe('Your quick one-liner after the scene'),
});
export const HotSeatAsk = z.object({
  kind: z.enum(['word', 'opinion']),
  spoken: z.string().describe('How you put them on the spot, out loud, including their name'),
  onScreen: z.string().describe('The question as shown on their phone, under 70 characters'),
});
export const HotSeatReact = z.object({ line: z.string(), sfx: z.string().nullable() });

export type ReactionOut = z.infer<typeof Reaction>;
export type ImprovOut = z.infer<typeof Improv>;
export type HotSeatAskOut = z.infer<typeof HotSeatAsk>;

export class Writer {
  private client: Anthropic | null;
  readonly enabled: boolean;

  constructor(apiKey: string | undefined) {
    this.client = apiKey ? new Anthropic({ apiKey, timeout: 12_000, maxRetries: 1 }) : null;
    this.enabled = !!this.client;
  }

  /** Ask for one structured piece of the show; null if Claude is off, slow, refuses or fails. */
  async write<S extends z.ZodType>(
    schema: S,
    opts: { rating: 'adult' | 'family'; richTags: boolean; context: string; task: string; maxTokens?: number },
  ): Promise<z.infer<S> | null> {
    if (!this.client) return null;
    const started = Date.now();
    try {
      const res = await this.client.messages.parse({
        model: MODEL,
        max_tokens: opts.maxTokens ?? 600,
        ...(MODEL.startsWith('claude-sonnet-5-5') ? { thinking: { type: 'between_tools' } } : {}),
        output_config: { effort: 'low', format: zodOutputFormat(schema) },
        system: [{ type: 'text', text: systemPrompt(opts.rating, opts.richTags), cache_control: { type: 'ephemeral', ttl: '1h' } }],
        messages: [{ role: 'user', content: `${opts.context}\n\nYOUR TASK NOW\n${opts.task}` }],
      } as never);
      const r = res as unknown as { stop_reason: string; parsed_output: z.infer<S> | null; usage: { cache_read_input_tokens?: number } };
      if (process.env.SHOW_DEBUG) console.log(`[writer] ${Date.now() - started}ms stop=${r.stop_reason} cache=${r.usage.cache_read_input_tokens}`);
      if (r.stop_reason === 'refusal' || !r.parsed_output) return null;
      return r.parsed_output;
    } catch (e) {
      console.warn(`[writer] failed after ${Date.now() - started}ms:`, e instanceof Error ? e.message : e);
      return null;
    }
  }
}
