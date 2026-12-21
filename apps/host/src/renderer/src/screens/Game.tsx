import { useEffect, useRef } from 'react';
import type { GameView, PublicPlayer, RoomState } from '@zinger/shared';
import { AvatarIcon } from '../components/Avatar';
import { HostTimer } from '../components/Timer';
import { playReveal, playVoteBar, rowsIn, slideInCards, titleSlam } from '../motion';

type Props = { room: RoomState; offset: number; onSkip: () => void; onNewRoom: () => void };

export function GameStage({ room, offset, onSkip, onNewRoom }: Props) {
  const g = room.game!;
  const byId = new Map(room.players.map((p) => [p.id, p]));
  const key = `${g.phase}-${g.round}-${g.matchup?.index ?? ''}`;

  let screen: JSX.Element;
  switch (g.phase) {
    case 'roundIntro':
      screen = <RoundIntro g={g} />;
      break;
    case 'writing':
      screen = <Writing g={g} players={room.players} />;
      break;
    case 'voting':
    case 'reveal':
      screen = <Matchup g={g} byId={byId} />;
      break;
    case 'scores':
      screen = <Scores g={g} byId={byId} title={`After round ${g.round}`} />;
      break;
    case 'gameOver':
      screen = <GameOver g={g} byId={byId} onNewRoom={onNewRoom} />;
      break;
  }

  return (
    <div className="game-stage">
      <div className="corner-code">{room.code}</div>
      {(g.phase === 'writing' || g.phase === 'voting') && <HostTimer deadline={g.deadline} offset={offset} />}
      <div key={key} className="screen-wrap">
        {screen}
      </div>
      {g.phase !== 'gameOver' && (
        <div className="host-controls">
          <button onClick={onSkip}>Skip ▸</button>
        </div>
      )}
    </div>
  );
}

function RoundIntro({ g }: { g: GameView }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) titleSlam(ref.current);
  }, []);
  return (
    <div className="center-col">
      <div ref={ref} className="big-title">Round {g.round}</div>
      <div className="sub-title">{g.multiplier > 1 ? `Every point is worth ×${g.multiplier}` : 'Two prompts each. Make them laugh.'}</div>
    </div>
  );
}

function Writing({ g, players }: { g: GameView; players: PublicPlayer[] }) {
  return (
    <div className="center-col">
      <div className="headline">Answer the prompts on your phone!</div>
      <div className="writing-grid">
        {players.map((p) => {
          const n = g.submitted[p.id] ?? 0;
          const done = n >= g.answersNeeded;
          return (
            <div key={p.id} className={`writer ${done ? 'done' : ''}`}>
              <AvatarIcon avatar={p.avatar} size={120} />
              <div className="pname">{p.name}</div>
              <div className="ticks">
                {Array.from({ length: g.answersNeeded }, (_, i) => (
                  <span key={i} className={i < n ? 'on' : ''} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Matchup({ g, byId }: { g: GameView; byId: Map<string, PublicPlayer> }) {
  const m = g.matchup!;
  const cards = useRef<HTMLDivElement>(null);
  const reveal = g.phase === 'reveal' && m.results;
  const noVotes = !!reveal && m.results!.every((r) => r.votes + r.audienceVotes === 0);

  useEffect(() => {
    if (!cards.current) return;
    if (!reveal) {
      slideInCards(cards.current.querySelectorAll('.answer-card'));
      return;
    }
    const bars = cards.current.querySelectorAll('.bar-fill');
    m.results!.forEach((r, i) => bars[i] && playVoteBar(bars[i], r.share, 300));
    const best = m.results!.reduce((a, b) => (b.share > a.share ? b : a));
    const winnerIdx = m.results!.every((r) => r.share === best.share) ? -1 : m.results!.indexOf(best);
    playReveal([...cards.current.querySelectorAll('.author')], winnerIdx >= 0 ? cards.current.querySelectorAll('.answer-card')[winnerIdx] : null);
  }, [reveal]);

  return (
    <div className="matchup">
      <div className="match-count">
        Matchup {m.index + 1} of {m.count}
      </div>
      <div className="prompt-banner">{m.prompt}</div>
      <div ref={cards} className="answers">
        {m.answers.map((a, i) => {
          const r = reveal ? m.results!.find((x) => x.answerId === a.id) : undefined;
          const author = r ? byId.get(r.playerId) : undefined;
          return (
            <div key={a.id} className={`answer-card c${i}`}>
              <div className="answer-text">{a.text}</div>
              {r && (
                <>
                  <div className="bar">
                    <div className="bar-fill" />
                  </div>
                  <div className="result-line">
                    <span>{noVotes ? '—' : `${Math.round(r.share * 100)}%`}</span>
                    <span>
                      {noVotes ? 'No votes' : `${r.votes} vote${r.votes === 1 ? '' : 's'}`}
                      {r.audienceVotes > 0 && ` + ${r.audienceVotes} audience`}
                    </span>
                    <span className="pts">+{r.points.toLocaleString()}</span>
                  </div>
                  <div className="author">
                    {author && <AvatarIcon avatar={author.avatar} size={64} />}
                    <span>{author?.name ?? 'Someone who left'}</span>
                    {r.sweep && <span className="tag sweep">CLEAN SWEEP!</span>}
                    {r.isSafety && <span className="tag safety">Safety answer</span>}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
      {!reveal && (
        <div className="votes-in">
          {m.votesIn} / {m.votersExpected} votes in · vote on your phone
        </div>
      )}
    </div>
  );
}

function Scores({ g, byId, title }: { g: GameView; byId: Map<string, PublicPlayer>; title: string }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (list.current) rowsIn(list.current.querySelectorAll('.score-row'));
  }, []);
  const ranked = Object.entries(g.scores).sort((a, b) => b[1] - a[1]);
  return (
    <div className="center-col">
      <div className="headline">{title}</div>
      <div ref={list} className="score-list">
        {ranked.map(([id, score], i) => {
          const p = byId.get(id);
          const gain = g.roundGains[id] ?? 0;
          return (
            <div key={id} className="score-row">
              <span className="rank">{i + 1}</span>
              {p && <AvatarIcon avatar={p.avatar} size={64} />}
              <span className="sname">{p?.name ?? '—'}</span>
              {g.phase === 'scores' && gain > 0 && <span className="gain">+{gain.toLocaleString()}</span>}
              <span className="sscore">{score.toLocaleString()}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function GameOver({ g, byId, onNewRoom }: { g: GameView; byId: Map<string, PublicPlayer>; onNewRoom: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) titleSlam(ref.current);
  }, []);
  const [winnerId] = Object.entries(g.scores).sort((a, b) => b[1] - a[1])[0] ?? [];
  const winner = winnerId ? byId.get(winnerId) : undefined;
  return (
    <div className="center-col">
      <div ref={ref} className="winner">
        {winner && <AvatarIcon avatar={winner.avatar} size={220} />}
        <div className="big-title">{winner?.name ?? 'Nobody'} wins!</div>
      </div>
      <Scores g={g} byId={byId} title="Final scores" />
      <button className="primary" onClick={onNewRoom}>
        New game
      </button>
    </div>
  );
}
