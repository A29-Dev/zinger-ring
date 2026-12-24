import { z } from 'zod';

/** The longest theme a host can type. */
export const THEME_MAX = 60;

/** How a themed game is laid out: fonts, window shapes, backdrop and how the answers sit on screen. */
export const ThemeStyle = z.enum(['storybook', 'neon', 'noir', 'comic', 'official']);
export type ThemeStyle = z.infer<typeof ThemeStyle>;

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** What a theme looks like on the host screen and the phones. */
export const ThemeLook = z.object({
  title: z.string(),
  tagline: z.string(),
  style: ThemeStyle,
  /** Emoji that drift around the desktop. */
  icons: z.array(z.string()),
  colors: z.object({
    bg1: Hex,
    bg2: Hex,
    bg3: Hex,
    ink: Hex,
    paper: Hex,
    primary: Hex,
    secondary: Hex,
    accent: Hex,
  }),
});
export type ThemeLook = z.infer<typeof ThemeLook>;

/** A themed game's state: loading while Claude writes it, failed if it could not (regular prompts are used). */
export const RoomTheme = z.object({
  name: z.string(),
  status: z.enum(['loading', 'ready', 'failed']),
  look: ThemeLook.nullable(),
});
export type RoomTheme = z.infer<typeof RoomTheme>;

// ---------- colours that stay readable ----------

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Mix two colours; t = 0 is all a, 1 is all b. */
export function mix(a: string, b: string, t: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return toHex(x.map((v, i) => v + (y[i] - v) * t));
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1..21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Move a colour towards black or white until it is readable against another. */
function readable(color: string, against: string, towards: string, ratio: number): string {
  for (let t = 0; t < 1; t += 0.05) {
    const c = mix(color, towards, t);
    if (contrast(c, against) >= ratio) return c;
  }
  return towards;
}

/** Fix up a palette Claude picked so text can always be read, whatever it chose. */
export function readableColors(c: ThemeLook['colors']): ThemeLook['colors'] {
  const ink = readable(c.ink, '#ffffff', '#000000', 10);
  return {
    ...c,
    ink,
    paper: readable(c.paper, ink, '#ffffff', 8),
    // White title-bar text sits on these two; ink text sits on the accent.
    primary: readable(c.primary, '#ffffff', '#000000', 4.5),
    secondary: readable(c.secondary, '#ffffff', '#000000', 3.5),
    accent: readable(c.accent, ink, '#ffffff', 5),
  };
}

/** CSS variables for a theme, shared by the host and the phones. The A/B answer colours never change (colourblind-safe). */
export function themeVars(look: ThemeLook): Record<string, string> {
  const c = look.colors;
  const onDesk = [c.bg1, c.bg2, c.bg3].every((bg) => contrast(bg, c.ink) >= 4) ? c.ink : '#ffffff';
  return {
    '--ink': c.ink,
    '--cream': c.paper,
    '--blue': c.primary,
    '--pink': c.secondary,
    '--orange': mix(c.secondary, c.primary, 0.35),
    '--yellow': c.accent,
    '--mint': mix(c.accent, '#ffffff', 0.35),
    '--lilac': mix(c.primary, '#ffffff', 0.62),
    '--desk': `linear-gradient(135deg, ${c.bg1} 0%, ${c.bg2} 45%, ${c.bg3} 100%)`,
    '--on-desk': onDesk,
  };
}
