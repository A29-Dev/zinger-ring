import { useEffect, useRef } from 'react';
import type { GameView, PublicPlayer, RoomState } from '@zinger/shared';
import { AvatarIcon } from '../components/Avatar';
import { PixelCursor } from '../components/Desktop';
import { HostTimer } from '../components/Timer';
import { Win } from '../components/Win';
import { audio } from '../audio';
import { cursorClick, playReveal, playVoteBar, rowsIn, slideInCards, titleSlam, winPop, winsCascade } from '../motion';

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
      screen = <Scores g={g} byId={byId} title={`scores_round_${g.round}.xls`} />;
      break;
    case 'gameOver':
      screen = <GameOver g={g} byId={byId} onNewRoom={onNewRoom} />;
      break;
  }

  const total = g.phase === 'writing' ? room.settings.answerSeconds : room.settings.voteSeconds;
  return (
    <div className="game-stage">
      <Win title="room" color="ink" className="corner-code">
        {room.code}
      </Win>
      {(g.phase === 'writing' || g.phase === 'voting') && <HostTimer deadline={g.deadline} offset={offset} totalSeconds={total} lastCall={g.phase === 'writing' && room.settings.narrator} />}
      <div key={key} className="screen-wrap">
        {screen}
      </div>
      {g.phase !== 'gameOver' && (
        <div className="host-controls">
          <button className="ghost" onClick={onSkip}>
            Skip ▸
          </button>
        </div>
      )}
    </div>
  );
}

function RoundIntro({ g }: { g: GameView }) {
  const ref = useRef<HTMLDivElement>(null);
  const win = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (win.current) winPop(win.current);
    if (ref.current) titleSlam(ref.current);
  }, []);
  return (
    <div className="center-col">
      <Win ref={win} title={`round_${g.round}.exe`} color="pink" className="intro-win">
        <div ref={ref} className="big-title">
          Round {g.round}
        </div>
        <div className="sub-title">{g.multiplier > 1 ? `Every point is worth ×${g.multiplier}` : 'Two prompts each. Make them laugh.'}</div>
      </Win>
    </div>
  );
}

function Writing({ g, players }: { g: GameView; players: PublicPlayer[] }) {
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (grid.current) winsCascade(grid.current.querySelectorAll('.writer'));
  }, []);
  return (
    <div className="center-col">
      <div className="headline">Answer the prompts on your phone!</div>
      <div ref={grid} className="writing-grid">
        {players.map((p) => {
          const n = g.submitted[p.id] ?? 0;
          const done = n >= g.answersNeeded;
          return (
            <Win key={p.id} title={done ? 'done!' : 'typing...'} color="lilac" className={`writer ${done ? 'done' : ''}`}>
              <AvatarIcon avatar={p.avatar} size={110} />
              <div className="pname">{p.name}</div>
              <div className="ticks">
                {Array.from({ length: g.answersNeeded }, (_, i) => (
                  <span key={i} className={i < n ? 'on' : ''} />
                ))}
              </div>
            </Win>
          );
        })}
      </div>
    </div>
  );
}

function Matchup({ g, byId }: { g: GameView; byId: Map<string, PublicPlayer> }) {
  const m = g.matchup!;
  const cards = useRef<HTMLDivElement>(null);
  const prompt = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const reveal = g.phase === 'reveal' && m.results;
  const noVotes = !!reveal && m.results!.every((r) => r.votes + r.audienceVotes === 0);

  useEffect(() => {
    if (!cards.current) return;
    const cardEls = cards.current.querySelectorAll('.answer-card');
    if (!reveal) {
      if (prompt.current) winPop(prompt.current);
      slideInCards(cardEls);
      return;
    }
    const bars = cards.current.querySelectorAll('.bar-fill');
    m.results!.forEach((r, i) => bars[i] && playVoteBar(bars[i], r.share, 300));
    audio.sfx('ui_coin', 0.6);
    const best = m.results!.reduce((a, b) => (b.share > a.share ? b : a));
    const winnerIdx = m.results!.every((r) => r.share === best.share) ? -1 : m.results!.indexOf(best);
    const winnerEl = winnerIdx >= 0 ? cardEls[winnerIdx] : null;
    playReveal([...cards.current.querySelectorAll('.author')], winnerEl);
    const stage = cards.current.closest('.stage');
    if (winnerEl && cursor.current && stage)
      cursorClick(cursor.current, winnerEl, stage, () => {
        audio.sfx('ui_click');
        winnerEl.classList.add('winner-flash');
      });
  }, [reveal]);

  return (
    <div className="matchup">
      <Win ref={prompt} title={`prompt_${m.index + 1}_of_${m.count}.txt`} color="ink" className="prompt-win">
        {m.prompt}
      </Win>
      <div ref={cards} className="answers">
        {m.answers.map((a, i) => {
          const r = reveal ? m.results!.find((x) => x.answerId === a.id) : undefined;
          const author = r ? byId.get(r.playerId) : undefined;
          return (
            <Win key={a.id} title={i === 0 ? 'answer_A.txt' : 'answer_B.txt'} className={`answer-card c${i}`}>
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
                    {r.isSafety && <span className="tag safety">safety_answer.bak</span>}
                  </div>
                </>
              )}
            </Win>
          );
        })}
      </div>
      {!reveal && (
        <div className="votes-in">
          {m.votesIn} / {m.votersExpected} votes in · vote on your phone
        </div>
      )}
      <div ref={cursor} className="win-cursor">
        <PixelCursor />
      </div>
    </div>
  );
}

function Scores({ g, byId, title }: { g: GameView; byId: Map<string, PublicPlayer>; title: string }) {
  const list = useRef<HTMLDivElement>(null);
  const win = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (win.current) winPop(win.current);
    if (list.current) rowsIn(list.current.querySelectorAll('.score-row'));
    audio.sfx('ui_coin', 0.7);
  }, []);
  const ranked = Object.entries(g.scores).sort((a, b) => b[1] - a[1]);
  return (
    <div className="center-col">
      <Win ref={win} title={title} color="mint" className="score-win">
        <div ref={list} className="score-list">
          {ranked.map(([id, score], i) => {
            const p = byId.get(id);
            const gain = g.roundGains[id] ?? 0;
            return (
              <div key={id} className="score-row">
                <span className="rank">{i + 1}.</span>
                {p && <AvatarIcon avatar={p.avatar} size={60} />}
                <span className="sname">{p?.name ?? '—'}</span>
                {g.phase === 'scores' && gain > 0 && <span className="gain">+{gain.toLocaleString()}</span>}
                <span className="sscore">{score.toLocaleString()}</span>
              </div>
            );
          })}
        </div>
      </Win>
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
        {winner && <AvatarIcon avatar={winner.avatar} size={200} />}
        <div className="big-title">{winner?.name ?? 'Nobody'} wins!</div>
      </div>
      <Scores g={g} byId={byId} title="final_scores.xls" />
      <button className="primary" onClick={onNewRoom}>
        New game
      </button>
    </div>
  );
}
