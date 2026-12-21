import type { Avatar } from '@zinger/shared';

// Same placeholder shapes as the phone; replaced by real character art in Phase 8.
const SHAPES: Record<string, JSX.Element> = {
  blob: <path d="M50 8c22 0 40 14 40 40s-16 44-40 44S10 74 10 48 28 8 50 8z" />,
  spike: <path d="M50 5l12 25 28-6-14 24 20 20-28 2-8 26-10-24-10 24-8-26-28-2 20-20-14-24 28 6z" />,
  square: <rect x="12" y="12" width="76" height="76" rx="18" />,
  star: <path d="M50 6l13 28 31 4-23 21 6 31-27-15-27 15 6-31L6 38l31-4z" />,
};

export function AvatarIcon({ avatar, size }: { avatar: Avatar; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill={avatar.color} aria-hidden>
      {SHAPES[avatar.preset] ?? SHAPES.blob}
      <circle cx="38" cy="45" r="6" fill="#1b1430" />
      <circle cx="62" cy="45" r="6" fill="#1b1430" />
      <path d="M38 64q12 10 24 0" stroke="#1b1430" strokeWidth="5" fill="none" strokeLinecap="round" />
    </svg>
  );
}
