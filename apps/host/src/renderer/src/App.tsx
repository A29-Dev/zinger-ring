import { useEffect, useRef, useState } from 'react';
import type { RoomSettings, RoomState } from '@zinger/shared';
import { Stage } from './components/Stage';
import { Desktop } from './components/Desktop';
import { ShowOverlay } from './components/ShowOverlay';
import { Win } from './components/Win';
import { audio, type Caption } from './audio';
import { connect, type HostSocket } from './socket';
import { Settings } from './screens/Settings';
import { Lobby } from './screens/Lobby';
import { GameStage } from './screens/Game';
import { History } from './screens/History';

const MUSIC: Record<string, string> = {
  roundIntro: 'lobby',
  writing: 'writing',
  voting: 'voting',
  reveal: 'voting',
  scores: 'scores',
  gameOver: 'finale',
};

export function App() {
  const sock = useRef<HostSocket | null>(null);
  const token = useRef('');
  const botsWanted = useRef(0);
  const [offset, setOffset] = useState(0);
  const [connected, setConnected] = useState(false);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<'main' | 'history'>('main');
  const [caption, setCaption] = useState<Caption | null>(null);
  const [muted, setMuted] = useState(audio.vol.master === 0);
  const serverUrl = useRef('');

  useEffect(() => {
    let s: HostSocket | undefined;
    audio.onCaption = setCaption;
    audio.onCueDone = (id) => sock.current?.emit('host:cueDone', { id });
    window.zinger.getConfig().then((cfg) => {
      token.current = cfg.hostToken;
      botsWanted.current = cfg.bots;
      serverUrl.current = cfg.serverUrl.replace(/\/$/, '');
      if (!cfg.hostToken) setError('No host token set. Add ZINGER_HOST_TOKEN to apps/host/.env');
      s = connect(cfg.serverUrl);
      sock.current = s;
      s.on('connect', () => {
        setConnected(true);
        // Take our room back after a network drop.
        const code = localStorage.getItem('zr.room');
        if (code) {
          s!.emit('host:resume', { hostToken: token.current, code }, (r) => {
            if (!r.ok) {
              localStorage.removeItem('zr.room');
              setRoom(null);
            }
          });
        }
      });
      s.on('disconnect', () => setConnected(false));
      s.on('room:state', (r) => {
        if (r.game) setOffset(r.game.serverNow - Date.now());
        setRoom(r);
      });
      s.on('show:cue', (cue) => audio.enqueue(cue, serverUrl.current));
      s.on('show:flush', () => audio.clear());
    });
    return () => {
      s?.close();
    };
  }, []);

  useSoundtrack(room);

  const createRoom = (settings: Partial<RoomSettings>) => {
    setError('');
    sock.current?.emit('host:createRoom', { hostToken: token.current, settings }, (r) => {
      if (!r.ok) return setError(r.error);
      localStorage.setItem('zr.room', r.data.code);
      if (botsWanted.current > 0) sock.current?.emit('host:addBots', { count: botsWanted.current });
    });
  };
  const leaveRoom = () => {
    localStorage.removeItem('zr.room');
    audio.clear();
    setRoom(null);
  };

  const byId = new Map((room?.players ?? []).map((p) => [p.id, p]));
  return (
    <Stage>
      <Desktop look={room?.theme?.look ?? null}>
        {!connected && (
          <Win title="network.exe" color="orange" className="conn">
            Dialing up the game server…
          </Win>
        )}
        {room?.game ? (
          <GameStage room={room} offset={offset} onSkip={() => sock.current?.emit('host:skip')}
            onControl={(action) => sock.current?.emit('host:control', { action })}
            onHide={(answerId) => sock.current?.emit('host:hideAnswer', { answerId })}
            onNewRoom={leaveRoom}
          />
        ) : room ? (
          <Lobby
            room={room}
            onKick={(playerId) => sock.current?.emit('host:kick', { playerId })}
            onStart={() => sock.current?.emit('host:startGame')}
            onAddBot={() => sock.current?.emit('host:addBots', { count: 1 })}
            onNewRoom={leaveRoom}
          />
        ) : view === 'history' ? (
          <History serverUrl={serverUrl.current} hostToken={token.current} onBack={() => setView('main')} />
        ) : (
          <Settings disabled={!connected} error={error} onCreate={createRoom} onHistory={() => setView('history')} />
        )}
        <ShowOverlay caption={caption} g={room?.game ?? null} byId={byId} offset={offset} />
        <div className="vol">
          <button
            className="ghost"
            onClick={() => {
              audio.setVolumes({ master: muted ? 0.9 : 0 });
              setMuted(!muted);
            }}
          >
            {muted ? '🔇 Sound off' : '🔊 Sound on'}
          </button>
        </div>
      </Desktop>
    </Stage>
  );
}

/** Music and ambience follow the screen; little sounds follow what changes in the room. */
function useSoundtrack(room: RoomState | null) {
  const prev = useRef<RoomState | null>(null);
  const lobbyTalk = useRef<ReturnType<typeof setInterval> | null>(null);
  const phase = room?.game?.phase ?? (room ? 'lobby' : 'menu');

  useEffect(() => {
    audio.music(MUSIC[phase] ?? 'lobby');
    audio.ambience(room?.game ? 'ambience_crowd' : 'ambience_crt');
    if (lobbyTalk.current) clearInterval(lobbyTalk.current);
    lobbyTalk.current = null;
    if (phase === 'lobby' && room?.settings.narrator) {
      audio.local('vo_lobby1');
      let n = 1;
      lobbyTalk.current = setInterval(() => audio.local(`vo_lobby${(n++ % 3) + 1}`), 45_000);
    }
    return () => {
      if (lobbyTalk.current) clearInterval(lobbyTalk.current);
    };
  }, [phase, !!room?.settings.narrator]);

  useEffect(() => {
    const was = prev.current;
    prev.current = room;
    if (!room || !was || was.code !== room.code) return;
    if (room.players.length > was.players.length) audio.sfx('ui_join');
    const g = room.game;
    const pg = was.game;
    if (!g || !pg) return;
    const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
    if (g.phase === 'writing' && pg.phase === 'writing' && sum(g.submitted) > sum(pg.submitted)) audio.sfx('ui_submit');
    if (g.phase === 'voting' && pg.phase === 'voting' && (g.matchup?.votesIn ?? 0) > (pg.matchup?.votesIn ?? 0)) audio.sfx('ui_vote', 0.7);
  }, [room]);
}
