import { describe, expect, it } from 'vitest';
import { answerParts, withoutDirections } from '@zinger/shared';
import { performAnswer, plainRead, readScript } from './reads';
import { CAST, CAST_KEYS, MC } from './voices';

describe('directions in [brackets]', () => {
  it('splits words from directions', () => {
    expect(answerParts('[whispers] hi [shouts] BYE')).toEqual([
      { text: 'whispers', direction: true },
      { text: ' hi ', direction: false },
      { text: 'shouts', direction: true },
      { text: ' BYE', direction: false },
    ]);
    expect(withoutDirections('[whispers] hi [shouts] BYE')).toBe('hi BYE');
    expect(answerParts('no [ close')).toEqual([{ text: 'no [ close', direction: false }]);
  });

  it('performs them where the player put them, over our own delivery', () => {
    expect(performAnswer('[Whispers] hi [SHOUTS!!] bye', { voice: 'old_timer', delivery: 'smug' })).toEqual({
      text: '[whispers] hi [shouts] bye',
      voice_id: CAST.old_timer.voiceId,
    });
    expect(performAnswer('hi', { voice: 'old_timer', delivery: 'smug' }).text).toBe('[smug] hi');
    expect(performAnswer('arr', { voice: 'pirate', delivery: '' }).text).toBe('[strong pirate accent] arr');
    // The player's direction beats the character's own mood, and nothing is said twice.
    expect(performAnswer('[shouts] boo', { voice: 'creep', delivery: 'whispers' }).text).toBe('[shouts] boo');
    expect(performAnswer('boo', { voice: 'creep', delivery: 'whispers' }).text).toBe('[whispers] boo');
    expect(performAnswer('[screams]', null)).toEqual({ text: '[screams] ...', voice_id: MC.voiceId });
  });

  it('are never spoken by the plain MC read', () => {
    expect(plainRead('main', 'P', ['[whispers] one', 'two'])).toBe('P ... one ... or ... two');
    expect(plainRead('main', 'P', ['[screams]', 'two'])).toContain('screams');
  });
});

describe('read-outs', () => {
  it('gives each answer its own voice between the MC lines', () => {
    const s = readScript('main', 'P', ['a', 'b'], [{ voice: 'diva', delivery: '' }, { voice: 'witch', delivery: 'deadpan' }]);
    expect(s.map((x) => x.text)).toEqual(['P...', 'a', 'or...', '[cackling witch voice] [deadpan] b']);
    expect(s[0].voice_id).toBe(MC.voiceId);
    expect(s[1].voice_id).toBe(CAST.diva.voiceId);
  });

  it('stays within ten voices for a full table', () => {
    const base = [...new Map(CAST_KEYS.map((k) => [CAST[k].voiceId, k])).values()].slice(0, 10);
    const s = readScript('final', 'P', base.map((_, i) => `answer ${i}`), base.map((voice) => ({ voice, delivery: '' })));
    expect(new Set(s.map((x) => x.voice_id)).size).toBeLessThanOrEqual(10);
    expect(s).toHaveLength(12);
  });
});
