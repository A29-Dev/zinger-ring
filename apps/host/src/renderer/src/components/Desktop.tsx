import type { CSSProperties, ReactNode } from 'react';
import { themeVars, type ThemeLook } from '@zinger/shared';

/** The pastel desktop everything sits on, with slow-drifting icons and sparkles. */
const DECOR = [
  { k: 'folder', x: 4, y: 12, d: 0 },
  { k: 'spark', x: 13, y: 70, d: 1.2 },
  { k: 'disk', x: 88, y: 8, d: 0.4 },
  { k: 'spark', x: 93, y: 46, d: 2.1 },
  { k: 'heart', x: 6, y: 88, d: 0.8 },
  { k: 'planet', x: 80, y: 84, d: 1.6 },
  { k: 'folder', x: 95, y: 72, d: 2.6 },
  { k: 'spark', x: 46, y: 4, d: 3.1 },
  { k: 'cursor', x: 30, y: 92, d: 1.9 },
];

/** Themed games swap the colours, the window style and the drifting icons. */
export function Desktop({ children, look = null }: { children: ReactNode; look?: ThemeLook | null }) {
  return (
    <div className={`desktop ${look ? `themed theme-${look.style}` : ''}`} style={look ? (themeVars(look) as CSSProperties) : undefined}>
      <div className="desk-grid" />
      {DECOR.map((d, i) => (
        <div key={i} className={`decor decor-${d.k}`} style={{ left: `${d.x}%`, top: `${d.y}%`, animationDelay: `${-d.d * 2}s` }}>
          {look?.icons.length ? <span className="decor-emoji">{look.icons[i % look.icons.length]}</span> : <DecorIcon kind={d.k} />}
        </div>
      ))}
      {children}
    </div>
  );
}

function DecorIcon({ kind }: { kind: string }) {
  switch (kind) {
    case 'folder':
      return (
        <svg viewBox="0 0 64 52" width="86">
          <path d="M3 9h22l6 6h30v34H3z" fill="#d9c8ff" stroke="#2a1f4f" strokeWidth="3" />
          <path d="M3 19h58v30H3z" fill="#e9dcff" stroke="#2a1f4f" strokeWidth="3" />
        </svg>
      );
    case 'disk':
      return (
        <svg viewBox="0 0 60 60" width="78">
          <rect x="3" y="3" width="54" height="54" rx="4" fill="#7ec8ff" stroke="#2a1f4f" strokeWidth="3" />
          <rect x="14" y="3" width="30" height="18" fill="#fff8ef" stroke="#2a1f4f" strokeWidth="3" />
          <rect x="11" y="32" width="38" height="25" fill="#fff8ef" stroke="#2a1f4f" strokeWidth="3" />
        </svg>
      );
    case 'heart':
      return (
        <svg viewBox="0 0 40 36" width="60">
          <path d="M20 34 4 18C-2 11 4 1 12 3c4 1 6 4 8 7 2-3 4-6 8-7 8-2 14 8 8 15z" fill="#ff7ac6" stroke="#2a1f4f" strokeWidth="3" />
        </svg>
      );
    case 'planet':
      return (
        <svg viewBox="0 0 80 60" width="100">
          <ellipse cx="40" cy="32" rx="38" ry="10" fill="none" stroke="#2a1f4f" strokeWidth="3" />
          <circle cx="40" cy="30" r="18" fill="#c8b6ff" stroke="#2a1f4f" strokeWidth="3" />
          <path d="M3 32c10 8 64 8 74 0" fill="none" stroke="#2a1f4f" strokeWidth="3" />
        </svg>
      );
    case 'cursor':
      return (
        <svg viewBox="0 0 24 34" width="38">
          <path d="M2 2v26l7-6 5 10 5-2-5-10h9z" fill="#fff" stroke="#2a1f4f" strokeWidth="2.5" strokeLinejoin="round" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 40 40" width="46">
          <path d="M20 0c2 12 8 18 20 20-12 2-18 8-20 20-2-12-8-18-20-20C12 18 18 12 20 0z" fill="#fff" stroke="#2a1f4f" strokeWidth="2" />
        </svg>
      );
  }
}

/** The pixel arrow cursor, used to "click" winners. */
export function PixelCursor({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 34" width="64">
      <path d="M2 2v26l7-6 5 10 5-2-5-10h9z" fill="#fff" stroke="#2a1f4f" strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  );
}
