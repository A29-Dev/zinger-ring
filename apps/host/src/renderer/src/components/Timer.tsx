import { useEffect, useRef, useState } from 'react';
import { audio } from '../audio';
import { Segments, Win } from './Win';

/** Time left as a Y2K loading bar. Ticks for the last five seconds, buzzes at zero. */
export function HostTimer({ deadline, offset, totalSeconds, lastCall = false }: { deadline: number | null; offset: number; totalSeconds: number; lastCall?: boolean }) {
  const [now, setNow] = useState(Date.now());
  const lastSec = useRef<number | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, []);
  const s = deadline === null ? null : Math.max(0, Math.ceil((deadline - (now + offset) - 300) / 1000));
  useEffect(() => {
    if (s === null || s === lastSec.current) return;
    if (lastSec.current !== null) {
      if (s > 0 && s <= 5) audio.sfx('ui_tick', 0.8);
      if (s === 0) audio.sfx('ui_buzzer', 0.8);
      if (s === 10 && lastCall) audio.local('vo_lastcall');
    }
    lastSec.current = s;
  }, [s]);
  if (s === null) return null;
  return (
    <Win title="time_left.exe" color={s <= 10 ? 'orange' : 'yellow'} className={`host-timer ${s <= 10 ? 'low' : ''}`}>
      <Segments value={s / totalSeconds} count={16} />
      <span className="secs">{s}</span>
    </Win>
  );
}
