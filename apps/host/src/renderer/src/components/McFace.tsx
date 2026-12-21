/** The MC: a cheeky CRT monitor. `talking` animates the mouth. */
export function McFace({ size = 140, talking = false }: { size?: number; talking?: boolean }) {
  return (
    <svg className={`mc-face ${talking ? 'talking' : ''}`} width={size} height={size} viewBox="0 0 120 120" aria-hidden>
      <rect x="8" y="8" width="104" height="84" rx="12" fill="#efe6d2" stroke="#2a1f4f" strokeWidth="4" />
      <rect x="18" y="17" width="84" height="62" rx="8" fill="#2f3cd6" stroke="#2a1f4f" strokeWidth="3" />
      <g className="mc-eyes" fill="#9ee8ff">
        <rect x="36" y="32" width="10" height="14" rx="3" />
        <rect x="74" y="32" width="10" height="14" rx="3" />
      </g>
      <path d="M33 28l14 3M87 28l-14 3" stroke="#9ee8ff" strokeWidth="3" strokeLinecap="round" />
      <ellipse className="mc-mouth" cx="60" cy="62" rx="14" ry="5" fill="#ff7ac6" />
      <circle cx="30" cy="56" r="5" fill="#ff7ac6" opacity=".55" />
      <circle cx="90" cy="56" r="5" fill="#ff7ac6" opacity=".55" />
      <path d="M44 92h32l6 16H38z" fill="#efe6d2" stroke="#2a1f4f" strokeWidth="4" strokeLinejoin="round" />
      <rect x="28" y="106" width="64" height="8" rx="3" fill="#efe6d2" stroke="#2a1f4f" strokeWidth="4" />
      <circle cx="100" cy="85" r="3" fill="#5ee6b5" />
    </svg>
  );
}
