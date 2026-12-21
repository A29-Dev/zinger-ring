import { forwardRef, type CSSProperties, type ReactNode } from 'react';

export type WinColor = 'blue' | 'pink' | 'orange' | 'mint' | 'lilac' | 'yellow' | 'ink';

/** A chunky Y2K desktop window: title bar, fake controls, cream body. */
export const Win = forwardRef<HTMLDivElement, { title: string; color?: WinColor; className?: string; style?: CSSProperties; children: ReactNode; bodyClass?: string }>(
  function Win({ title, color = 'blue', className = '', style, children, bodyClass = '' }, ref) {
    return (
      <div ref={ref} className={`win win-${color} ${className}`} style={style}>
        <div className="win-bar">
          <span className="win-title">{title}</span>
          <span className="win-ctrls">
            <i>_</i>
            <i>□</i>
            <i>×</i>
          </span>
        </div>
        <div className={`win-body ${bodyClass}`}>{children}</div>
      </div>
    );
  },
);

/** Segmented Y2K progress bar; value 0..1. */
export function Segments({ value, count = 20, color }: { value: number; count?: number; color?: string }) {
  const on = Math.round(Math.max(0, Math.min(1, value)) * count);
  return (
    <div className="segments">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={i < on ? 'on' : ''} style={i < on && color ? { background: color } : undefined} />
      ))}
    </div>
  );
}
