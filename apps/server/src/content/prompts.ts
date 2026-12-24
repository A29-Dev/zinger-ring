import type { RoomSettings } from '@zinger/shared';
import { shuffle, type Rng } from '../game/assign';
import { ADULT_PROMPTS } from './prompts-adult';
import { FAMILY_PROMPTS } from './prompts-family';
import { BACKWARDS_ADULT, BACKWARDS_FAMILY } from './backwards';

export { ADULT_PROMPTS, FAMILY_PROMPTS };

/** Share of prompts drawn from the adult pool in an adult-rated game. */
const ADULT_SHARE = 0.6;

/** A dealt prompt, with who wrote it when a player did (so they never have to answer their own). */
export interface DealtPrompt {
  text: string;
  author: string | null;
  authorId: string | null;
}

interface PackItem {
  text: string;
  authorName: string | null;
  authorId?: string | null;
  rating?: 'adult' | 'family';
}

/**
 * Deals prompts with no repeats within a game.
 * Order: prompts players wrote for this game, then the pack (the group's library for the Custom pack),
 * then the built-in bank, which starts over only when it runs dry.
 */
export class PromptDeck {
  private adult: string[] = [];
  private family: string[] = [];
  private used = new Set<string>();
  /** Player-written prompts for this game, not dealt yet. */
  private room: PackItem[] = [];
  private library: PackItem[] = [];
  /** Prompts Claude wrote for this game. */
  private fresh: PackItem[] = [];

  /** Themed answers for the Backwards round. */
  private backwards: string[] = [];

  constructor(
    private rating: RoomSettings['rating'],
    private rng: Rng = Math.random,
    used: Iterable<string> = [],
    private pack: RoomSettings['promptPack'] = 'base',
  ) {
    this.used = new Set([...used].map((u) => u.toLowerCase()));
  }

  /** Prompts dealt so far (saved so a resumed game doesn't repeat them). */
  usedPrompts(): string[] {
    return [...this.used];
  }

  /** Prompts players wrote for this game: dealt before anything else, in a random order. */
  addRoomPrompts(items: { text: string; authorName: string | null; authorId?: string | null }[]) {
    const fresh = items.filter((i) => !this.used.has(i.text.toLowerCase()) && !this.room.some((r) => r.text.toLowerCase() === i.text.toLowerCase()));
    // Deal authors in turn (popped from the end), so one round's prompts come from different people.
    const byAuthor = new Map<string, PackItem[]>();
    for (const it of shuffle([...this.room, ...fresh], this.rng)) {
      const k = it.authorId ?? it.authorName ?? '';
      byAuthor.set(k, [...(byAuthor.get(k) ?? []), it]);
    }
    const queues = shuffle([...byAuthor.values()], this.rng);
    const order: PackItem[] = [];
    while (queues.some((q) => q.length)) for (const q of queues) if (q.length) order.push(q.pop()!);
    this.room = order.reverse();
  }

  /** The group's saved library, used by the Custom pack. Family games only get family-rated prompts. */
  setLibrary(items: PackItem[]) {
    const ok = items.filter((i) => this.rating === 'adult' || i.rating === 'family');
    this.library = shuffle(ok, this.rng);
  }

  /** Prompts Claude wrote for this game: dealt after the players' own (and the Custom pack), before the bank. */
  addFresh(texts: string[]) {
    const known = new Set([...this.used, ...this.fresh.map((f) => f.text.toLowerCase())]);
    const add = texts.filter((t) => !known.has(t.toLowerCase())).map((text) => ({ text, authorName: null }));
    this.fresh = shuffle([...this.fresh, ...add], this.rng);
    return add.length;
  }

  /** Themed answers for the Backwards round, used before the built-in ones. */
  setBackwards(items: string[]) {
    this.backwards = items;
  }

  /** Fresh prompts not dealt yet. */
  freshLeft(): number {
    return this.fresh.filter((f) => !this.used.has(f.text.toLowerCase())).length;
  }

  /** Player-written prompts still to be dealt (write-your-own plays until this is 0). */
  customLeft(): number {
    return this.room.filter((r) => !this.used.has(r.text.toLowerCase())).length;
  }

  private nextFrom(list: PackItem[]): PackItem | null {
    while (list.length) {
      const it = list.pop()!;
      if (!this.used.has(it.text.toLowerCase())) return it;
    }
    return null;
  }

  private drawBase(pool: 'adult' | 'family'): string {
    const src = pool === 'adult' ? ADULT_PROMPTS : FAMILY_PROMPTS;
    let deck = pool === 'adult' ? this.adult : this.family;
    if (deck.length === 0) {
      deck = shuffle(src.filter((p) => !this.used.has(p.toLowerCase())), this.rng);
      if (deck.length === 0) deck = shuffle(src, this.rng); // pool exhausted: allow repeats
      if (pool === 'adult') this.adult = deck;
      else this.family = deck;
    }
    return deck.pop()!;
  }

  private drawOne(): DealtPrompt {
    const own = this.nextFrom(this.room);
    const item = own ?? (this.pack === 'custom' ? this.nextFrom(this.library) : null) ?? this.nextFrom(this.fresh);
    if (item) {
      this.used.add(item.text.toLowerCase());
      return { text: item.text, author: item.authorName, authorId: item.authorId ?? null };
    }
    const text = this.drawBase(this.rating === 'adult' && this.rng() < ADULT_SHARE ? 'adult' : 'family');
    this.used.add(text.toLowerCase());
    return { text, author: null, authorId: null };
  }

  takeItems(n: number): DealtPrompt[] {
    const out: DealtPrompt[] = [];
    for (let guard = 0; out.length < n && guard < n * 50; guard++) {
      const p = this.drawOne();
      if (!out.some((o) => o.text === p.text)) out.push(p);
    }
    return out;
  }

  /** Unused bank prompts, without dealing them (bots borrow these to write their own). */
  sample(n: number): string[] {
    const src = this.rating === 'adult' ? [...ADULT_PROMPTS, ...FAMILY_PROMPTS] : FAMILY_PROMPTS;
    return shuffle(src.filter((p) => !this.used.has(p.toLowerCase())), this.rng).slice(0, n);
  }

  take(n: number): string[] {
    return this.takeItems(n).map((p) => p.text);
  }

  /** An answer for the Backwards bonus round, not dealt before in this game. */
  takeBackwards(): string {
    const themed = this.backwards.filter((p) => !this.used.has(p.toLowerCase()));
    const pool = themed.length ? themed : this.rating === 'adult' && this.rng() < ADULT_SHARE ? [...BACKWARDS_ADULT, ...BACKWARDS_FAMILY] : BACKWARDS_FAMILY;
    const fresh = pool.filter((p) => !this.used.has(p.toLowerCase()));
    const src = fresh.length ? fresh : pool;
    const p = src[Math.floor(this.rng() * src.length)];
    this.used.add(p.toLowerCase());
    return p;
  }
}
