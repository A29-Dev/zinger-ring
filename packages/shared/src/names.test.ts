import { describe, expect, it } from 'vitest';
import { cleanName } from './names';

describe('cleanName', () => {
  it('accepts normal names', () => {
    expect(cleanName('  Sam  ')).toEqual({ ok: true, name: 'Sam' });
    expect(cleanName('Zoë-2')).toEqual({ ok: true, name: 'Zoë-2' });
  });
  it('rejects short, long and blocked names', () => {
    expect(cleanName('a').ok).toBe(false);
    expect(cleanName('abcdefghijklm').ok).toBe(false);
    expect(cleanName('n4zi boi').ok).toBe(false);
  });
});
