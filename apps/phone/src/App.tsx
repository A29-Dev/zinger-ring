import { useEffect, useRef, useState } from 'react';
import { GAME_NAME, MIN_PLAYERS, NAME_MAX, PROMPTS_EACH, type Avatar, type Role, themeVars, type RoomState, type YouView } from '@zinger/shared';
import { GameScreen, PromptWriter } from './Game';
import { deviceToken, socket, vibrate } from './socket';

const COLORS = ['#ff5d73', '#ffb347', '#ffe156', '#5be37d', '#4cc9f0', '#7b6cff', '#f15bb5', '#c9c9c9'];
const PRESETS = ['blob', 'spike', 'square', 'star'];

type Session = { code: string; name: string; avatar: Avatar };

function codeFromUrl(): string {
  const m = location.pathname.match(/^\/join\/([a-zA-Z]{4})/);
  return m ? m[1].toUpperCase() : '';
}

function loadSession(): Session | null {
  try {
    return JSON.parse(localStorage.getItem('zr.session') ?? 'null');
  } catch {
    return null;
  }
}

export function App() {
  const saved = loadSession();
  const urlCode = codeFromUrl();
  const [code, setCode] = useState(urlCode || saved?.code || '');
  const [name, setName] = useState(saved?.name ?? '');
  const [avatar, setAvatar] = useState<Avatar>(saved?.avatar ?? { preset: 'blob', color: COLORS[Math.floor(Math.random() * COLORS.length)] });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [me, setMe] = useState<{ playerId: string; role: Role } | null>(null);
  const [room, setRoomRaw] = useState<RoomState | null>(null);
  const [you, setYou] = useState<YouView | null>(null);
  const [offset, setOffset] = useState(0);
  const setRoom = (r: RoomState | null) => {
    if (r?.game) setOffset(r.game.serverNow - Date.now());
    setRoomRaw(r);
  };
  const [connected, setConnected] = useState(socket.connected);
  const session = useRef<Session | null>(saved && (!urlCode || saved.code === urlCode) ? saved : null);

  // Themed games recolour the phone too.
  const look = room?.theme?.look ?? null;
  const lookKey = look ? JSON.stringify(look) : '';
  useEffect(() => {
    if (!look) return;
    const root = document.documentElement;
    const vars = Object.entries(themeVars(look));
    vars.forEach(([k, v]) => root.style.setProperty(k, v));
    root.dataset.theme = look.style;
    return () => {
      vars.forEach(([k]) => root.style.removeProperty(k));
      delete root.dataset.theme;
    };
  }, [lookKey]);

  const join = (s: Session, silent = false) => {
    setBusy(true);
    socket.emit('player:join', { ...s, deviceToken: deviceToken() }, (r) => {
      setBusy(false);
      if (r.ok) {
        session.current = s;
        localStorage.setItem('zr.session', JSON.stringify(s));
        setMe({ playerId: r.data.playerId, role: r.data.role });
        setError('');
        if (!silent) vibrate(30);
      } else {
        if (silent) {
          // Old session no longer valid (room gone): back to the join form.
          session.current = null;
          localStorage.removeItem('zr.session');
          setMe(null);
          setRoom(null);
        } else setError(r.error);
        vibrate([20, 40, 20]);
      }
    });
  };

  useEffect(() => {
    const onConnect = () => {
      setConnected(true);
      // Re-attach to our seat after a refresh, network drop or screen lock.
      if (session.current) join(session.current, true);
    };
    const onDisconnect = () => setConnected(false);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('room:state', setRoom);
    socket.on('you:state', setYou);
    socket.on('you:kicked', () => {
      session.current = null;
      localStorage.removeItem('zr.session');
      setMe(null);
      setRoom(null);
      setError('The host removed you from the room');
    });
    socket.on('room:closed', (reason) => {
      session.current = null;
      localStorage.removeItem('zr.session');
      setMe(null);
      setRoom(null);
      setError(reason);
    });
    if (socket.connected) onConnect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('room:state', setRoom);
      socket.off('you:state', setYou);
      socket.off('you:kicked');
      socket.off('room:closed');
    };
  }, []);

  if (!me || !room) {
    return (
      <main className="screen">
        <h1 className="logo">ZINGER <span>RING</span></h1>
        <form
          className="card"
          data-title="join.exe"
          onSubmit={(e) => {
            e.preventDefault();
            join({ code: code.toUpperCase(), name, avatar });
          }}
        >
          <label>
            Room code
            <input
              className="code-input"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 4))}
              placeholder="ABCD"
              autoCapitalize="characters"
              autoComplete="off"
              inputMode="text"
              required
            />
          </label>
          <label>
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={NAME_MAX} placeholder="Name" autoComplete="nickname" required />
          </label>
          <div className="avatar-pick">
            {PRESETS.map((p) => (
              <button type="button" key={p} className={`avatar-opt ${avatar.preset === p ? 'on' : ''}`} onClick={() => setAvatar({ ...avatar, preset: p })}>
                <AvatarIcon avatar={{ ...avatar, preset: p }} size={44} />
              </button>
            ))}
          </div>
          <div className="color-pick">
            {COLORS.map((c) => (
              <button type="button" key={c} aria-label={`colour ${c}`} className={`swatch ${avatar.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setAvatar({ ...avatar, color: c })} />
            ))}
          </div>
          {error && <p className="error">{error}</p>}
          <button className="big" disabled={busy || !connected || code.length !== 4 || name.trim().length < 2}>
            {connected ? (busy ? 'Joining…' : 'Join') : 'Connecting…'}
          </button>
        </form>
      </main>
    );
  }

  const self = room.players.find((p) => p.id === me.playerId);
  const enough = room.players.length >= MIN_PLAYERS;
  const themeLoading = room.theme?.status === 'loading';
  return (
    <main className="screen">
      {!connected && <div className="banner">Reconnecting…</div>}
      <header className="topbar">
        <span>{room.code}</span>
        <span>{self?.name ?? (me.role === 'audience' ? 'Audience' : '')}</span>
      </header>
      {room.phase === 'lobby' ? (
        <section className="card center" data-title="lobby.exe">
          {self && <AvatarIcon avatar={self.avatar} size={96} />}
          {room.theme && room.theme.status !== 'failed' && <p className="theme-tag">Tonight: {room.theme.look?.title ?? room.theme.name}</p>}
          {me.role === 'audience' ? (
            <p className="status">You're in the audience. You'll vote once the game starts.</p>
          ) : self?.isVip ? (
            <>
              <p className="vip">VIP</p>
              <p className="status">
                {room.players.length} player{room.players.length === 1 ? '' : 's'} in.{' '}
                {!enough ? `Need at least ${MIN_PLAYERS}.` : themeLoading ? 'Writing the theme…' : 'Start when everyone is here.'}
              </p>
              <button className="big" disabled={!enough || themeLoading} onClick={() => { vibrate(40); socket.emit('player:startGame'); }}>
                Everybody's in
              </button>
            </>
          ) : (
            <p className="status">You're in! Waiting for the VIP to start…</p>
          )}
          {me.role === 'player' && <LobbyPrompts room={room} playerId={me.playerId} />}
        </section>
      ) : room.game ? (
        <GameScreen room={room} you={you?.playerId === me.playerId ? you : null} offset={offset} />
      ) : (
        <section className="card center" data-title="zinger_ring.exe">
          <p className="status">Look at the stream!</p>
        </section>
      )}
    </main>
  );
}

/** Lobby: anyone can add prompts for tonight (they also join the group's Custom pack). */
function LobbyPrompts({ room, playerId }: { room: RoomState; playerId: string }) {
  const [open, setOpen] = useState(false);
  const mine = room.promptCounts[playerId] ?? 0;
  const pack = room.settings.promptPack;
  const note =
    pack === 'writeYourOwn'
      ? `Tonight everyone writes ${PROMPTS_EACH} prompts. Get ahead now!`
      : 'Add your own prompts. They get played first tonight.';
  if (!open)
    return (
      <div className="lobby-prompts">
        <p className="status small">{note}</p>
        <button className="secondary" onClick={() => setOpen(true)}>
          ✏️ Add prompts{mine ? ` (${mine} added)` : ''}
        </button>
      </div>
    );
  return (
    <div className="lobby-prompts open">
      <PromptWriter heading={mine ? `${mine} added` : 'Your prompt'} />
      <button className="link" onClick={() => setOpen(false)}>
        Done
      </button>
    </div>
  );
}

export function AvatarIcon({ avatar, size }: { avatar: Avatar; size: number }) {
  const shape: Record<string, JSX.Element> = {
    blob: <path d="M50 8c22 0 40 14 40 40s-16 44-40 44S10 74 10 48 28 8 50 8z" />,
    spike: <path d="M50 5l12 25 28-6-14 24 20 20-28 2-8 26-10-24-10 24-8-26-28-2 20-20-14-24 28 6z" />,
    square: <rect x="12" y="12" width="76" height="76" rx="18" />,
    star: <path d="M50 6l13 28 31 4-23 21 6 31-27-15-27 15 6-31L6 38l31-4z" />,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill={avatar.color} aria-hidden>
      {shape[avatar.preset] ?? shape.blob}
      <circle cx="38" cy="45" r="6" fill="#2a1f4f" />
      <circle cx="62" cy="45" r="6" fill="#2a1f4f" />
      <path d="M38 64q12 10 24 0" stroke="#1b1430" strokeWidth="5" fill="none" strokeLinecap="round" />
    </svg>
  );
}
