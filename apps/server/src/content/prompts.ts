import type { RoomSettings } from '@zinger/shared';
import { shuffle, type Rng } from '../game/assign';
import { ADULT_PROMPTS } from './prompts-adult';
import { FAMILY_PROMPTS } from './prompts-family';
import { BACKWARDS_ADULT, BACKWARDS_FAMILY } from './backwards';

export { ADULT_PROMPTS, FAMILY_PROMPTS };

/** Share of prompts drawn from the adult pool in an adult-rated game. */
const ADULT_SHARE = 0.6;

/** Deals prompts with no repeats within a game; starts over only when a pool runs dry. */
export class PromptDeck {
  private adult: string[] = [];
  private family: string[] = [];
  private used = new Set<string>();

  constructor(
    private rating: RoomSettings['rating'],
    private rng: Rng = Math.random,
    used: Iterable<string> = [],
  ) {
    this.used = new Set(used);
  }

  /** Prompts dealt so far (saved so a resumed game doesn't repeat them). */
  usedPrompts(): string[] {
    return [...this.used];
  }

  private draw(pool: 'adult' | 'family'): string {
    const src = pool === 'adult' ? ADULT_PROMPTS : FAMILY_PROMPTS;
    let deck = pool === 'adult' ? this.adult : this.family;
    if (deck.length === 0) {
      deck = shuffle(src.filter((p) => !this.used.has(p)), this.rng);
      if (deck.length === 0) deck = shuffle(src, this.rng); // pool exhausted: allow repeats
      if (pool === 'adult') this.adult = deck;
      else this.family = deck;
    }
    const p = deck.pop()!;
    this.used.add(p);
    return p;
  }

  take(n: number): string[] {
    const out: string[] = [];
    while (out.length < n) {
      const pool = this.rating === 'adult' && this.rng() < ADULT_SHARE ? 'adult' : 'family';
      const p = this.draw(pool);
      if (!out.includes(p)) out.push(p);
    }
    return out;
  }

  /** An answer for the Backwards bonus round, not dealt before in this game. */
  takeBackwards(): string {
    const pool = this.rating === 'adult' && this.rng() < ADULT_SHARE ? [...BACKWARDS_ADULT, ...BACKWARDS_FAMILY] : BACKWARDS_FAMILY;
    const fresh = pool.filter((p) => !this.used.has(p));
    const src = fresh.length ? fresh : pool;
    const p = src[Math.floor(this.rng() * src.length)];
    this.used.add(p);
    return p;
  }
}
