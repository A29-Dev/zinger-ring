import { useState } from 'react';
import { DEFAULT_MAX_PLAYERS, MAX_PLAYERS_LIMIT, MIN_PLAYERS, type RoomSettings } from '@zinger/shared';
import { Win } from '../components/Win';
import { audio } from '../audio';

const SAVED = 'zr.settings';

export function Settings({ disabled, error, onCreate, onHistory }: { disabled: boolean; error: string; onCreate: (s: Partial<RoomSettings>) => void; onHistory: () => void }) {
  const [s, setS] = useState<RoomSettings>(() => ({
    maxPlayers: DEFAULT_MAX_PLAYERS,
    audience: true,
    rating: 'adult',
    mainRounds: 3,
    answerSeconds: 90,
    voteSeconds: 20,
    events: true,
    narrator: true,
    bonusRound: true,
    finalRound: true,
    ...JSON.parse(localStorage.getItem(SAVED) ?? '{}'),
  }));
  const set = <K extends keyof RoomSettings>(k: K, v: RoomSettings[K]) => {
    audio.sfx('ui_click', 0.6);
    setS((o) => ({ ...o, [k]: v }));
  };

  return (
    <div className="settings">
      <h1 className="logo">
        ZINGER <span>RING</span>
      </h1>
      <Win title="Control Panel — zinger_ring.cfg" color="blue" className="panel">
        <Row label="Max players">
          <Stepper value={s.maxPlayers} min={MIN_PLAYERS} max={MAX_PLAYERS_LIMIT} onChange={(v) => set('maxPlayers', v)} />
        </Row>
        <Row label="Main rounds">
          <div className="seg">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} className={s.mainRounds === n ? 'on' : ''} onClick={() => set('mainRounds', n)}>{n}</button>
            ))}
            <button className={s.mainRounds === 'unlimited' ? 'on' : ''} onClick={() => set('mainRounds', 'unlimited')}>∞</button>
          </div>
        </Row>
        <Row label={<>Extra rounds<small>Backwards bonus, then the final</small></>}>
          <div className="seg">
            <button className={s.bonusRound ? 'on' : ''} onClick={() => set('bonusRound', !s.bonusRound)}>Bonus</button>
            <button className={s.finalRound ? 'on' : ''} onClick={() => set('finalRound', !s.finalRound)}>Final</button>
          </div>
        </Row>
        <Row label="Content">
          <div className="seg">
            <button className={s.rating === 'adult' ? 'on' : ''} onClick={() => set('rating', 'adult')}>Adult</button>
            <button className={s.rating === 'family' ? 'on' : ''} onClick={() => set('rating', 'family')}>Family-friendly</button>
          </div>
        </Row>
        <Row label="Answer time">
          <Stepper value={s.answerSeconds} min={30} max={180} step={15} suffix="s" onChange={(v) => set('answerSeconds', v)} />
        </Row>
        <Row label="Vote time">
          <Stepper value={s.voteSeconds} min={10} max={45} step={5} suffix="s" onChange={(v) => set('voteSeconds', v)} />
        </Row>
        <Row label="Audience">
          <Toggle on={s.audience} onChange={(v) => set('audience', v)} />
        </Row>
        <Row label="Random events">
          <Toggle on={s.events} onChange={(v) => set('events', v)} />
        </Row>
        <Row label={<>Live MC<small>Claude writes the jokes, ElevenLabs does the voices</small></>}>
          <Toggle on={s.narrator} onChange={(v) => set('narrator', v)} />
        </Row>
      </Win>
      {error && <p className="err">{error}</p>}
      <div className="settings-actions">
      <button
        className="primary"
        disabled={disabled}
        onClick={() => {
          localStorage.setItem(SAVED, JSON.stringify(s));
          onCreate(s);
        }}
      >
        Open the room
      </button>
      <button className="ghost" onClick={onHistory}>
        Game history
      </button>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="row">
      <span>{label}</span>
      {children}
    </div>
  );
}

function Stepper({ value, min, max, step = 1, suffix = '', onChange }: { value: number; min: number; max: number; step?: number; suffix?: string; onChange: (v: number) => void }) {
  return (
    <div className="stepper">
      <button onClick={() => onChange(Math.max(min, value - step))}>−</button>
      <span>{value}{suffix}</span>
      <button onClick={() => onChange(Math.min(max, value + step))}>+</button>
    </div>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <button className={`toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)}>{on ? 'On' : 'Off'}</button>;
}
