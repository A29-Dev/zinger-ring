import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { GAME_NAME, MIN_PLAYERS, type PublicPlayer, type RoomState } from '@zinger/shared';
import { AvatarIcon } from '../components/Avatar';
import { idleBob, popIn } from '../motion';

export function Lobby({ room, onKick, onStart, onNewRoom, onAddBot }: { room: RoomState; onKick: (id: string) => void; onStart: () => void; onNewRoom: () => void; onAddBot: () => void }) {
  const [qr, setQr] = useState('');
  useEffect(() => {
    QRCode.toDataURL(room.joinUrl, { margin: 1, width: 520, color: { dark: '#1b1430', light: '#ffffff' } }).then(setQr);
  }, [room.joinUrl]);

  const host = room.joinUrl.replace(/^https?:\/\//, '').replace(/\/join\/.*$/, '');
  const slots = Array.from({ length: room.settings.maxPlayers }, (_, i) => room.players[i]);
  const canStart = room.players.length >= MIN_PLAYERS;

  return (
    <div className="lobby">
      <div className="lobby-left">
        <h1 className="title small">{GAME_NAME}</h1>
        <p className="join-at">Join at <b>{host}</b></p>
        <div className="code">{room.code.split('').map((c, i) => <span key={i}>{c}</span>)}</div>
        {qr && <img className="qr" src={qr} alt="QR code to join" />}
        <p className="meta">
          {room.settings.rating === 'family' ? 'Family-friendly' : 'Adult content'} ·{' '}
          {room.settings.mainRounds === 'unlimited' ? 'Unlimited rounds' : `${room.settings.mainRounds} rounds`}
          {room.audienceCount > 0 && ` · ${room.audienceCount} in the audience`}
        </p>
      </div>
      <div className="lobby-right">
        <div className="grid">
          {slots.map((p, i) => (p ? <PlayerCard key={p.id} p={p} i={i} onKick={onKick} /> : <div key={`e${i}`} className="slot empty">Waiting…</div>))}
        </div>
        <div className="lobby-actions">
          {room.phase === 'lobby' ? (
            <>
              <button className="primary" disabled={!canStart} onClick={onStart}>
                {canStart ? 'Start game' : `Need ${MIN_PLAYERS - room.players.length} more`}
              </button>
              <button className="ghost" onClick={onNewRoom}>New room</button>
              {room.players.length < room.settings.maxPlayers && (
                <button className="ghost" onClick={onAddBot} title="Add a bot player for testing">+ Bot</button>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function PlayerCard({ p, i, onKick }: { p: PublicPlayer; i: number; onKick: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current || !face.current) return;
    popIn(ref.current);
    const bob = idleBob(face.current, i * 150);
    return () => {
      bob.revert();
    };
  }, []);
  return (
    <div ref={ref} className={`slot ${p.connected ? '' : 'away'}`}>
      <div ref={face}><AvatarIcon avatar={p.avatar} size={150} /></div>
      <div className="pname">{p.name}</div>
      {p.isVip && <div className="badge">VIP</div>}
      {p.isBot && <div className="badge bot">BOT</div>}
      {!p.connected && <div className="badge away">away</div>}
      <button className="kick" onClick={() => onKick(p.id)} title="Kick">✕</button>
    </div>
  );
}
