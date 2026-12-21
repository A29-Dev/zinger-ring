import { useEffect, useState } from 'react';

/** Seconds left until a server deadline, corrected for clock offset. */
export function useSecondsLeft(deadline: number | null, offset: number): number | null {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (deadline === null) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [deadline]);
  if (deadline === null) return null;
  // Small bias so a fresh 20s timer reads 20, not 21, after network delay.
  return Math.max(0, Math.ceil((deadline - (now + offset) - 300) / 1000));
}

export function Timer({ deadline, offset }: { deadline: number | null; offset: number }) {
  const s = useSecondsLeft(deadline, offset);
  if (s === null) return null;
  return <div className={`timer ${s <= 10 ? 'low' : ''}`}>{s}</div>;
}
