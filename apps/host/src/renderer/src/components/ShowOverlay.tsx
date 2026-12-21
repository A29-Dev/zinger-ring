import { useEffect, useRef, useState } from 'react';
import type { GameView, PublicPlayer } from '@zinger/shared';
import { audio, type Caption } from '../audio';
import { winPop } from '../motion';
import { AvatarIcon } from './Avatar';
import { McFace } from './McFace';
import { Segments, Win } from './Win';

/** The MC's on-screen presence: messenger captions, improv scenes, sound-effect toasts and the hot seat. */
export function ShowOverlay({ caption, g, byId, offset }: { caption: Caption | null; g: GameView | null; byId: Map<string, PublicPlayer>; offset: number }) {
  const line = caption?.kind === 'line' ? caption : null;
  const scene = caption?.kind === 'scene' ? caption : null;
  const sfx = caption?.kind === 'sfx' ? caption : null;
  const hs = g?.hotSeat ?? null;

  return (
    <div className="show-overlay">
      {line && <Messenger key={line.text} speaker={line.speaker} text={line.text} isMc={line.mc} />}
      {scene && <Scene key={scene.title} scene={scene} />}
      {sfx && <SfxToast key={sfx.label} label={sfx.label} />}
      {hs && <HotSeat key={hs.playerId + hs.question} hs={hs} player={byId.get(hs.playerId)} offset={offset} />}
    </div>
  );
}

function Messenger({ speaker, text, isMc }: { speaker: string; text: string; isMc: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (ref.current) winPop(ref.current);
    // Type the caption out at roughly speaking pace.
    const t = setInterval(() => setShown((n) => (n >= text.length ? n : n + 2)), 28);
    return () => clearInterval(t);
  }, [text]);
  return (
    <Win ref={ref} title={`${speaker.toLowerCase().replace(/\s+/g, '_')}.exe — Messenger`} color="pink" className="messenger">
      <div className="msgr-row">
        {isMc && <McFace size={112} talking />}
        <div className="msgr-bubble">
          <div className="msgr-name">{speaker}</div>
          <div className="msgr-text" style={{ fontSize: text.length > 220 ? 24 : text.length > 140 ? 28 : 32 }}>
            <span>
              {text.slice(0, shown)}
              <span className="caret">▌</span>
            </span>
          </div>
        </div>
      </div>
    </Win>
  );
}

function Scene({ scene }: { scene: Extract<Caption, { kind: 'scene' }> }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) winPop(ref.current);
    audio.sfx('ui_window_open');
  }, []);
  // Reveal lines in proportion to how far through the audio we are, weighted by length.
  const total = scene.lines.reduce((n, l) => n + l.text.length + 12, 0);
  let acc = 0;
  const visible = scene.lines.filter((l) => {
    const startsAt = acc / total;
    acc += l.text.length + 12;
    return startsAt <= scene.at + 0.02;
  });
  const colors = ['blue', 'orange'];
  return (
    <Win ref={ref} title={`IMPROV.EXE — ${scene.title}`} color="lilac" className="scene-win">
      <div className="scene-cast">
        {scene.cast.map((c, i) => (
          <div key={c.name} className={`cast-card ${colors[i]}`}>
            <div className="cast-name">{c.name}</div>
            <div className="cast-blurb">{c.blurb}</div>
          </div>
        ))}
      </div>
      <div className="scene-lines">
        {visible.map((l, i) => {
          const who = scene.cast.findIndex((c) => c.name === l.speaker);
          return (
            <div key={i} className={`scene-line ${who === 1 ? 'right' : 'left'} ${colors[Math.max(0, who)]}`}>
              <b>{l.speaker}:</b> {l.text}
            </div>
          );
        })}
      </div>
    </Win>
  );
}

function SfxToast({ label }: { label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) winPop(ref.current);
  }, []);
  const file = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 28);
  return (
    <Win ref={ref} title="Now playing" color="mint" className="sfx-toast">
      ♪ {file}.wav
    </Win>
  );
}

function HotSeat({ hs, player, offset }: { hs: NonNullable<GameView['hotSeat']>; player?: PublicPlayer; offset: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (ref.current) winPop(ref.current);
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, []);
  useEffect(() => audio.sfx('ui_error'), []);
  const left = Math.max(0, hs.deadline - (now + offset));
  return (
    <Win ref={ref} title="HOT_SEAT.EXE — Warning" color="orange" className="hotseat-win">
      <div className="hs-row">
        <div className="hs-warn">!</div>
        <div className="hs-main">
          <div className="hs-who">
            {player && <AvatarIcon avatar={player.avatar} size={72} />} {player?.name ?? 'Someone'}, you're on the spot
          </div>
          <div className="hs-q">{hs.question}</div>
          {hs.answered ? (
            <div className="hs-answer">{hs.answer ? `“${hs.answer}”` : '…they froze.'}</div>
          ) : (
            <>
              <Segments value={left / 20_000} count={20} color="#ff8a3d" />
              <div className="hs-hint">Answer on your phone!</div>
            </>
          )}
        </div>
      </div>
    </Win>
  );
}
