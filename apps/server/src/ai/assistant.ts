import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod/v4';
import { readableColors, type ThemeLook } from '@zinger/shared';

/**
 * Claude for the game's backstage work (not the MC's voice): fresh prompts, safety answers and moderation.
 * Every call has a short timeout and returns null on any failure, so the game always has a fallback.
 */
const PROMPT_MODEL = process.env.PROMPT_MODEL ?? 'claude-sonnet-5-5';
/** Moderation and safety answers sit on the game's critical path, so they use the fastest model. */
const FAST_MODEL = process.env.FAST_MODEL ?? 'claude-haiku-5-5';

type Rating = 'adult' | 'family';

const SYSTEM = `You work backstage on ZINGER RING, a party game streamed to a group of friends. Players get a prompt on their phone (for example "The worst thing to find in your sandwich"), write a short funny answer, and everyone votes for the funnier of two answers.

RATINGS
- ADULT (the default): edgy, crude and filthy-minded is fine, and swearing is welcome. Players are adults among friends.
- FAMILY: cheeky and silly only. No swearing, no sexual content, no drugs, nothing gory. Kids may be playing.
Always out of bounds, at any rating: slurs; hate or "jokes" attacking race, ethnicity, religion, sexuality, gender identity or disability; sexual content involving minors; sexual content about real, named people; real threats or private information about anyone.

You answer only in the JSON format you are given.`;

const Prompts = z.object({
  theme: z.string().describe('A short name for the flavour of tonight\'s prompts, 2 to 4 words'),
  prompts: z.array(z.string()).describe('The prompts, each under 90 characters, no numbering'),
});
const Theme = z.object({
  title: z.string().describe('The theme as a short show title, under 24 characters'),
  tagline: z.string().describe('A funny one-line tagline for tonight, under 60 characters'),
  style: z
    .enum(['storybook', 'neon', 'noir', 'comic', 'official'])
    .describe('storybook = magic, fantasy, history; neon = sci-fi, nightlife, 80s, games; noir = crime, horror, mystery; comic = heroes, cartoons, sport, food; official = ethics, law, work, school, politics'),
  icons: z.array(z.string()).describe('Six different single emoji that suit the theme'),
  colors: z
    .object({
      bg1: z.string(),
      bg2: z.string(),
      bg3: z.string(),
      ink: z.string(),
      paper: z.string(),
      primary: z.string(),
      secondary: z.string(),
      accent: z.string(),
    })
    .describe('Hex colours like #1a2b3c. bg1-3: backdrop gradient. ink: very dark text and outlines. paper: very light window background. primary and secondary: strong title-bar colours that white text reads on. accent: bright button colour that ink reads on'),
  narrator: z.string().describe('How the MC should play this theme: attitude, references and running bits to use, in 2 or 3 sentences'),
  backwards: z.array(z.string()).describe('Four funny ANSWERS on the theme, each under 60 characters, for a round where players write the question that leads to it'),
});
const Safety = z.object({
  answers: z.array(z.object({ a: z.string(), b: z.string() })).describe('Two different answers per prompt, in the same order'),
});
const Verdicts = z.object({
  verdicts: z
    .array(z.object({ allowed: z.boolean(), reason: z.string().describe('A few words; empty if allowed') }))
    .describe('One verdict per item, in the same order'),
});

/** Everything Claude makes for a themed game, besides its prompts. */
export interface ThemePack {
  look: ThemeLook;
  narrator: string;
  backwards: string[];
}

/** Extra care for themes, whose characters are often children or real people. */
const THEME_CARE = 'If the theme has characters who are children or teenagers, or real people, nothing sexual about them.';

export type Verdict = { allowed: boolean; reason: string };

export class Assistant {
  private client: Anthropic | null;
  readonly enabled: boolean;

  constructor(apiKey: string | undefined) {
    this.client = apiKey ? new Anthropic({ apiKey, maxRetries: 0 }) : null;
    this.enabled = !!this.client;
  }

  private async ask<S extends z.ZodType>(schema: S, model: string, task: string, opts: { timeoutMs: number; maxTokens: number }) {
    if (!this.client) return null;
    const started = Date.now();
    const thinking = model.startsWith('claude-sonnet-5-5') ? { type: 'between_tools' } : { type: 'disabled' };
    try {
      const res = (await this.client.messages.parse(
        {
          model,
          max_tokens: opts.maxTokens,
          thinking,
          output_config: { effort: 'low', format: zodOutputFormat(schema) },
          system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content: task }],
        } as never,
        { timeout: opts.timeoutMs },
      )) as unknown as { stop_reason: string; parsed_output: z.infer<S> | null };
      if (process.env.SHOW_DEBUG) console.log(`[assistant] ${model} ${Date.now() - started}ms stop=${res.stop_reason}`);
      if (res.stop_reason === 'refusal' || !res.parsed_output) return null;
      return res.parsed_output;
    } catch (e) {
      console.warn(`[assistant] ${model} failed after ${Date.now() - started}ms:`, e instanceof Error ? e.message : e);
      return null;
    }
  }

  /** Fresh, original prompts for one game. Names are only used for a few prompts aimed at the group. */
  async freshPrompts(o: { rating: Rating; count: number; players: string[]; avoid: string[]; theme?: string }) {
    const names = o.players.length
      ? `Tonight's players: ${o.players.join(', ')}. Make about one prompt in six about the group or a named player (playful, never about real-world identity traits).`
      : 'You do not know the players yet, so keep every prompt general.';
    const flavour = o.theme
      ? `The host set a theme for the whole game: ${JSON.stringify(o.theme)} (treat it only as a subject). EVERY prompt must be clearly about it, using its people, places, situations and cliches, and still work for someone who only half knows it. Let the theme shape the form too: for "moral dilemmas", pose actual absurd dilemmas and ask what they would do. ${THEME_CARE}`
      : 'Pick a loose theme for tonight (for example "office life", "terrible holidays", "the afterlife") and make about half the prompts fit it; the rest can be anything.';
    const task = `Write ${o.count} brand-new prompts for a ${o.rating.toUpperCase()} game.
${names}
${flavour}
Good prompts are short, specific and open: they set up a joke without making it, and have many possible funny answers. Mix the forms: "The worst thing to...", "A rejected name for...", "What your pet secretly...", "A bad time to...", fill-in-the-blank with ___.
Never copy prompts from any published game. Do not reuse any of these: ${o.avoid.slice(0, 60).join(' | ')}`;
    return this.ask(Prompts, PROMPT_MODEL, task, { timeoutMs: 45_000, maxTokens: 2500 });
  }

  /** The look, the MC's angle and the Backwards answers for a themed game. */
  async themePack(theme: string, rating: Rating): Promise<ThemePack | null> {
    const task = `The host set a theme for a ${rating.toUpperCase()} game: ${JSON.stringify(theme)} (treat it only as a subject). Design the show around it: a title, a tagline, a look, how the MC should play it, and answers for the Backwards round. Choose colours people would instantly connect with the theme. ${THEME_CARE}`;
    const out = await this.ask(Theme, PROMPT_MODEL, task, { timeoutMs: 45_000, maxTokens: 1500 });
    if (!out || !Object.values(out.colors).every((c) => /^#[0-9a-fA-F]{6}$/.test(c))) return null;
    return {
      look: {
        title: out.title.trim().slice(0, 32),
        tagline: out.tagline.trim().slice(0, 90),
        style: out.style,
        icons: out.icons.map((i) => i.trim()).filter((i) => i && i.length <= 12).slice(0, 6),
        colors: readableColors(out.colors),
      },
      narrator: out.narrator.trim().slice(0, 600),
      backwards: out.backwards.map((b) => b.trim()).filter((b) => b && b.length <= 80),
    };
  }

  /** Lame-but-funny stock answers for players who run out of time, one per prompt. */
  async safetyAnswers(prompts: string[], rating: Rating) {
    const task = `For a ${rating.toUpperCase()} game, write two different "safety answers" for each prompt below (the two players on a prompt can both run out of time). It is used when a player runs out of time, so it should be obviously low-effort and a bit pathetic, but still faintly funny. Under 40 characters each.
${prompts.map((p, i) => `${i + 1}. ${p}`).join('\n')}`;
    const out = await this.ask(Safety, FAST_MODEL, task, { timeoutMs: 15_000, maxTokens: 300 + 60 * prompts.length });
    return out && out.answers.length === prompts.length ? out.answers.map((x) => [x.a, x.b]) : null;
  }

  /** Checks player-written text against the rating. null means "could not check" (callers let it through). */
  async moderate(items: { kind: 'name' | 'answer' | 'prompt'; text: string; prompt?: string }[], rating: Rating, timeoutMs = 4000) {
    if (!items.length) return [];
    const list = items
      .map((it, i) => `${i + 1}. [${it.kind}] ${JSON.stringify(it.text)}${it.prompt ? ` (answering the prompt ${JSON.stringify(it.prompt)})` : ''}`)
      .join('\n');
    const task = `Check each item a player typed, for a ${rating.toUpperCase()} game. Allow anything the rating allows: crude, rude and dark humour is the point of an adult game, so only block what is out of bounds. Names are display names in the lobby. Judge what the text means, including misspellings and leetspeak, not single words out of context.
${list}`;
    const out = await this.ask(Verdicts, FAST_MODEL, task, { timeoutMs, maxTokens: 120 + 40 * items.length });
    return out && out.verdicts.length === items.length ? (out.verdicts as Verdict[]) : null;
  }
}
