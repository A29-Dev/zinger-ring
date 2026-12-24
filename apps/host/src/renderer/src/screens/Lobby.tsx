import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { MIN_PLAYERS, PROMPTS_EACH, type PublicPlayer, type RoomState } from '@zinger/shared';
import { AvatarIcon } from '../components/Avatar';
import { Win } from '../components/Win';
import { idleBob, winPop } from '../motion';

export function Lobby({ room, onKick, onStart, onNewRoom, onAddBot }: { room: RoomState; onKick: (id: string) => void; onStart: () => void; onNewRoom: () => void; onAddBot: () => void }) {
  const [qr, setQr] = useState('');
  useEffect(() => {
    QRCode.toDataURL(room.joinUrl, { margin: 1, width: 520, color: { dark: '#1b1430', light: '#ffffff' } }).then(setQr);
  }, [room.joinUrl]);

  const host = room.joinUrl.replace(/^https?:\/\//, '').replace(/\/join\/.*$/, '');
  const slots = Array.from({ length: room.settings.maxPlayers }, (_, i) => room.players[i]);
  const enough = room.players.length >= MIN_PLAYERS;
  const theme = room.theme;
  const canStart = enough && theme?.status !== 'loading';
  const added = Object.values(room.promptCounts ?? {}).reduce((a, b) => a + b, 0);

  return (
    <div className="lobby">
      <div className="lobby-left">
        <h1 className="logo small">
          ZINGER <span>RING</span>
        </h1>
        <Win title="join.exe" color="pink" className="join-win">
        <p className="join-at">Go to <b>{host}</b> and enter</p>
        <div className="code">{room.code.split('').map((c, i) => <span key={i}>{c}</span>)}</div>
        {qr && <img className="qr" src={qr} alt="QR code to join" />}
        </Win>
        <p className="meta">
          {room.settings.rating === 'family' ? 'Family-friendly' : 'Adult content'} ·{' '}
          {room.settings.promptPack === 'writeYourOwn'
            ? `Write your own (${PROMPTS_EACH} each)`
            : room.settings.mainRounds === 'unlimited'
              ? 'Unlimited rounds'
              : `${room.settings.mainRounds} rounds`}
          {room.settings.promptPack === 'custom' && room.libraryCount !== null && ` · Custom pack (${room.libraryCount} prompts)`}
          {added > 0 && ` · ${added} new prompt${added === 1 ? '' : 's'} added`}
          {room.audienceCount > 0 && ` · ${room.audienceCount} in the audience`}
        </p>
      </div>
      <div className="lobby-right">
        {theme && (
          <div className={`theme-banner ${theme.status}`}>
            <b>{theme.look?.title ?? theme.name}</b>
            <span>
              {theme.status === 'failed'
                ? 'Couldn’t write prompts for this theme, so tonight uses the regular ones.'
                : theme.look?.tagline || (theme.status === 'loading' ? 'Writing prompts and redecorating…' : 'Tonight’s theme')}
            </span>
          </div>
        )}
        <Win title={`C:\\PLAYERS — ${room.players.length} of ${room.settings.maxPlayers} connected`} color="blue" className="players-win">
        <div className="grid">
          {slots.map((p, i) => (p ? <PlayerCard key={p.id} p={p} i={i} onKick={onKick} prompts={room.promptCounts?.[p.id] ?? 0} /> : <div key={`e${i}`} className="slot empty">waiting...</div>))}
        </div>
        </Win>
        <div className="lobby-actions">
          {room.phase === 'lobby' ? (
            <>
              <button className="primary" disabled={!canStart} onClick={onStart}>
                {!enough ? `Need ${MIN_PLAYERS - room.players.length} more` : canStart ? 'Start game' : 'Writing your theme…'}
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

function PlayerCard({ p, i, onKick, prompts }: { p: PublicPlayer; i: number; onKick: (id: string) => void; prompts: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current || !face.current) return;
    winPop(ref.current);
    const bob = idleBob(face.current, i * 150);
    return () => {
      bob.revert();
    };
  }, []);
  return (
    <div ref={ref} className={`slot filled ${p.connected ? '' : 'away'}`}>
      <div ref={face}><AvatarIcon avatar={p.avatar} size={140} /></div>
      <div className="icon-label">{p.name}</div>
      {p.isVip && <div className="badge">VIP</div>}
      {p.isBot && <div className="badge bot">BOT</div>}
      {!p.connected && <div className="badge away">away</div>}
      {prompts > 0 && <div className="badge pen" title="Prompts added">✏️ {prompts}</div>}
      <button className="kick" onClick={() => onKick(p.id)} title="Kick">✕</button>
    </div>
  );
}
