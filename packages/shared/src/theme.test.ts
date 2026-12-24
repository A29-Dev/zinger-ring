import { describe, expect, it } from 'vitest';
import { contrast, readableColors, themeVars, type ThemeLook } from './theme';
import { RoomSettings } from './schemas';

const hex = () => `#${Math.floor(Math.random() * 2 ** 24).toString(16).padStart(6, '0')}`;

describe('themes', () => {
  it('makes any palette readable', () => {
    for (let i = 0; i < 300; i++) {
      const c = readableColors({ bg1: hex(), bg2: hex(), bg3: hex(), ink: hex(), paper: hex(), primary: hex(), secondary: hex(), accent: hex() });
      expect(contrast(c.ink, c.paper)).toBeGreaterThanOrEqual(8);
      expect(contrast(c.ink, c.accent)).toBeGreaterThanOrEqual(5);
      expect(contrast('#ffffff', c.primary)).toBeGreaterThanOrEqual(4.5);
      const vars = themeVars({ title: '', tagline: '', style: 'neon', icons: [], colors: c } as ThemeLook);
      expect(contrast(c.ink, vars['--mint'])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('defaults to a regular game and tidies what the host typed', () => {
    expect(RoomSettings.parse({}).theme).toBe('');
    expect(RoomSettings.parse({ theme: '   Harry   Potter ' }).theme).toBe('Harry Potter');
    expect(RoomSettings.parse({ theme: '    ' }).theme).toBe('');
  });
});
