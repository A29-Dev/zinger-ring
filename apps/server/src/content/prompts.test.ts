import { describe, expect, it } from 'vitest';
import { ADULT_PROMPTS, FAMILY_PROMPTS, PromptDeck } from './prompts';

describe('prompt bank', () => {
  it('has 300+ unique prompts', () => {
    const all = [...FAMILY_PROMPTS, ...ADULT_PROMPTS];
    expect(all.length).toBeGreaterThanOrEqual(300);
    expect(new Set(all.map((p) => p.toLowerCase())).size).toBe(all.length);
  });

  it('never deals adult prompts in a family game', () => {
    const deck = new PromptDeck('family');
    const dealt = deck.take(150);
    expect(dealt.every((p) => FAMILY_PROMPTS.includes(p))).toBe(true);
  });

  it('does not repeat prompts within a game until the pool runs dry', () => {
    const deck = new PromptDeck('adult');
    const dealt = [...deck.take(40), ...deck.take(40), ...deck.take(40)];
    expect(new Set(dealt).size).toBe(dealt.length);
  });
});
