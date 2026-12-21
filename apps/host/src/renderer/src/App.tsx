import { useEffect, useRef, useState } from 'react';
import type { RoomSettings, RoomState } from '@zinger/shared';
import { Stage } from './components/Stage';
import { connect, type HostSocket } from './socket';
import { Settings } from './screens/Settings';
import { Lobby } from './screens/Lobby';

export function App() {
  const sock = useRef<HostSocket | null>(null);
  const token = useRef('');
  const [connected, setConnected] = useState(false);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let s: HostSocket | undefined;
    window.zinger.getConfig().then((cfg) => {
      token.current = cfg.hostToken;
      if (!cfg.hostToken) setError('No host token set. Add ZINGER_HOST_TOKEN to apps/host/.env');
      s = connect(cfg.serverUrl);
      sock.current = s;
      s.on('connect', () => {
        setConnected(true);
        // Take our room back after a network drop.
        const code = sessionStorage.getItem('zr.room');
        if (code) {
          s!.emit('host:resume', { hostToken: token.current, code }, (r) => {
            if (!r.ok) {
              sessionStorage.removeItem('zr.room');
              setRoom(null);
            }
          });
        }
      });
      s.on('disconnect', () => setConnected(false));
      s.on('room:state', setRoom);
    });
    return () => {
      s?.close();
    };
  }, []);

  const createRoom = (settings: Partial<RoomSettings>) => {
    setError('');
    sock.current?.emit('host:createRoom', { hostToken: token.current, settings }, (r) => {
      if (r.ok) sessionStorage.setItem('zr.room', r.data.code);
      else setError(r.error);
    });
  };

  return (
    <Stage>
      {!connected && <div className="conn">Connecting to the game server…</div>}
      {room ? (
        <Lobby
          room={room}
          onKick={(playerId) => sock.current?.emit('host:kick', { playerId })}
          onStart={() => sock.current?.emit('host:startGame')}
          onNewRoom={() => {
            sessionStorage.removeItem('zr.room');
            setRoom(null);
          }}
        />
      ) : (
        <Settings disabled={!connected} error={error} onCreate={createRoom} />
      )}
    </Stage>
  );
}
