import { useEffect, useState } from 'react';

export function HostTimer({ deadline, offset }: { deadline: number | null; offset: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, []);
  if (deadline === null) return null;
  const s = Math.max(0, Math.ceil((deadline - (now + offset) - 300) / 1000));
  return <div className={`host-timer ${s <= 10 ? 'low' : ''}`}>{s}</div>;
}
