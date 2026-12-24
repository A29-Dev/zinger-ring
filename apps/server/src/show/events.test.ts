import { describe, expect, it } from 'vitest';
import { EventBag, eventSlots } from './events';

describe('random events', () => {
  it('lands on every other matchup, never two quiet ones in a row', () => {
    for (let n = 3; n <= 10; n++)
      for (const r of [0.1, 0.9]) {
        const slots = eventSlots(n, () => r);
        expect(slots.length).toBeGreaterThanOrEqual(Math.floor(n / 2));
        // More than the old rate (one on the third of every four).
        expect(slots.length).toBeGreaterThan(Math.floor((n + 1) / 4));
        slots.slice(1).forEach((s, i) => expect(s - slots[i]).toBe(2));
      }
    expect(eventSlots(3, () => 0.9)).toEqual([0, 2]);
  });

  it('plays every kind before repeating one, and never the same twice in a row', () => {
    for (let t = 0; t < 50; t++) {
      const bag = new EventBag();
      const seen = Array.from({ length: 18 }, () => bag.draw());
      for (let i = 0; i < 18; i += 6) expect(new Set(seen.slice(i, i + 6)).size).toBe(6);
      seen.slice(1).forEach((e, i) => expect(e).not.toBe(seen[i]));
    }
  });

  it('keeps court for later when nobody can plead', () => {
    const bag = new EventBag();
    const seen = Array.from({ length: 12 }, () => bag.draw((e) => e !== 'court'));
    expect(seen).not.toContain('court');
    expect(bag.draw((e) => e === 'court')).toBe('court');
  });
});
