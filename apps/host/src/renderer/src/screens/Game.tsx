import { useEffect, useRef, useState } from 'react';
import { answerParts, PROMPTS_EACH, type GameView, type HostControlAction, type PublicPlayer, type RoomState } from '@zinger/shared';
import { AvatarIcon } from '../components/Avatar';
import { PixelCursor } from '../components/Desktop';
import { HostTimer } from '../components/Timer';
import { Win } from '../components/Win';
import { audio } from '../audio';
import { cursorClick, playReveal, playVoteBar, rowsIn, slideInCards, titleSlam, winPop, winsCascade } from '../motion';

type Props = {
  room: RoomState;
  offset: number;
  onSkip: () => void;
  onControl: (a: HostControlAction) => void;
  onHide: (answerId: string) => void;
  onNewRoom: () => void;
};

export function GameStage({ room, offset, onSkip, onControl, onHide, onNewRoom }: Props) {
  // An older server sends no round kind: treat it as a main round.
  const g: GameView = { ...room.game!, roundKind: room.game!.roundKind ?? 'main', mainRound: room.game!.mainRound ?? room.game!.round };
  const byId = new Map(room.players.map((p) => [p.id, p]));
  const key = `${g.phase}-${g.round}-${g.matchup?.index ?? ''}`;

  let screen: JSX.Element;
  switch (g.phase) {
    case 'promptWriting':
      screen = (
        <Writing
          g={g}
          players={room.players}
          headline={`Write ${PROMPTS_EACH} prompts on your phone!`}
          counts={room.promptCounts ?? {}}
          needed={PROMPTS_EACH}
        />
      );
      break;
    case 'roundIntro':
      screen = <RoundIntro g={g} tagline={room.theme?.look?.tagline} />;
      break;
    case 'writing':
      screen = <Writing g={g} players={room.players} />;
      break;
    case 'voting':
    case 'reveal':
      screen = g.roundKind === 'main' ? <Matchup g={g} byId={byId} /> : <PoolMatchup g={g} byId={byId} />;
      break;
    case 'scores':
      screen = (
        <>
          <Scores g={g} byId={byId} title={g.roundKind === 'bonus' ? 'scores_bonus.xls' : `scores_round_${g.mainRound}.xls`} />
          {g.awaitingHost && <ContinueDialog onControl={onControl} round={g.mainRound} />}
        </>
      );
      break;
    case 'gameOver':
      screen = <GameOver g={g} byId={byId} onNewRoom={onNewRoom} />;
      break;
  }

  const answers = g.matchup?.answers.length ?? 0;
  const total =
    g.phase === 'promptWriting'
      ? PROMPT_WRITING_SECONDS
      : g.phase === 'writing'
      ? room.settings.answerSeconds
      : room.settings.voteSeconds + (g.roundKind === 'main' ? 0 : answers * (g.roundKind === 'final' ? 3 : 2));
  return (
    <div className="game-stage">
      <Win title="room" color="ink" className="corner-code">
        {room.code}
      </Win>
      {(g.phase === 'writing' || g.phase === 'voting' || g.phase === 'promptWriting') && <HostTimer deadline={g.deadline} offset={offset} totalSeconds={total} lastCall={g.phase === 'writing' && room.settings.narrator} />}
      <div key={key} className="screen-wrap">
        {screen}
      </div>
      {g.endAfterRound && <div className="wrap-badge">⏏ Wrapping up after this round</div>}
      {g.phase !== 'gameOver' && <HostMenu g={g} onSkip={onSkip} onControl={onControl} onHide={onHide} />}
    </div>
  );
}

function RoundIntro({ g, tagline }: { g: GameView; tagline?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const win = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (win.current) winPop(win.current);
    if (ref.current) titleSlam(ref.current);
  }, []);
  const [file, title, sub, color] =
    g.roundKind === 'bonus'
      ? (['backwards.exe', 'Backwards!', 'Here’s the answer. You write the question.', 'blue'] as const)
      : g.roundKind === 'final'
        ? (['FINAL_ROUND.exe', 'The Final', 'One prompt. Three votes each. Huge points.', 'orange'] as const)
        : ([
            `round_${g.mainRound}.exe`,
            `Round ${g.mainRound}`,
            g.multiplier > 1 ? `Every point is worth ×${g.multiplier}` : tagline || 'Two prompts each. Make them laugh.',
            'pink',
          ] as const);
  return (
    <div className="center-col">
      <Win ref={win} title={file} color={color} className="intro-win">
        <div ref={ref} className="big-title">
          {title}
        </div>
        <div className="sub-title">{sub}</div>
      </Win>
    </div>
  );
}

/** Matches the server's TIMINGS.promptWritingMs. */
const PROMPT_WRITING_SECONDS = 150;

function Writing({
  g,
  players,
  headline,
  counts,
  needed,
}: {
  g: GameView;
  players: PublicPlayer[];
  headline?: string;
  counts?: Record<string, number>;
  needed?: number;
}) {
  const goal = needed ?? g.answersNeeded;
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (grid.current) winsCascade(grid.current.querySelectorAll('.writer'));
  }, []);
  return (
    <div className="center-col">
      <div className="headline">
        {headline ?? (g.roundKind === 'bonus'
          ? 'Write the question on your phone!'
          : g.roundKind === 'final'
            ? 'Final answers on your phone!'
            : 'Answer the prompts on your phone!')}
      </div>
      <div ref={grid} className="writing-grid">
        {players.map((p) => {
          const n = (counts ?? g.submitted)[p.id] ?? 0;
          const done = n >= goal;
          return (
            <Win key={p.id} title={done ? 'done!' : 'typing...'} color="lilac" className={`writer ${done ? 'done' : ''}`}>
              <AvatarIcon avatar={p.avatar} size={110} />
              <div className="pname">{p.name}</div>
              <div className="ticks">
                {Array.from({ length: goal }, (_, i) => (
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

/** An answer, with any [directions] for the voice shown as stage directions. */
function AnswerText({ text }: { text: string }) {
  if (text === HIDDEN) return <>{text}</>;
  return (
    <>
      {answerParts(text).map((p, i) => (p.direction ? <i key={i} className="direction">{p.text}</i> : <span key={i}>{p.text}</span>))}
    </>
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
              <div className="answer-text"><AnswerText text={a.text} /></div>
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

const LETTERS = 'ABCDEFGHIJ';

/** Bonus and final: every player's answer on screen at once. */
function PoolMatchup({ g, byId }: { g: GameView; byId: Map<string, PublicPlayer> }) {
  const m = g.matchup!;
  const grid = useRef<HTMLDivElement>(null);
  const prompt = useRef<HTMLDivElement>(null);
  const reveal = g.phase === 'reveal' && m.results;
  useEffect(() => {
    if (!grid.current) return;
    const els = grid.current.querySelectorAll('.pool-card');
    if (!reveal) {
      if (prompt.current) winPop(prompt.current);
      winsCascade(els);
      return;
    }
    audio.sfx('ui_coin', 0.6);
    playReveal([...grid.current.querySelectorAll('.author')], grid.current.querySelector('.pool-card.top'));
  }, [reveal]);
  const bonus = g.roundKind === 'bonus';
  // On reveal, best first.
  const order = reveal
    ? [...m.answers].sort((a, b) => (m.results!.find((r) => r.answerId === b.id)?.points ?? 0) - (m.results!.find((r) => r.answerId === a.id)?.points ?? 0))
    : m.answers;
  return (
    <div className="matchup pool">
      <Win ref={prompt} title={bonus ? 'the_answer.txt — what was the question?' : 'final_prompt.txt'} color={bonus ? 'blue' : 'orange'} className="prompt-win">
        {bonus ? <>A: “{m.prompt}”</> : m.prompt}
      </Win>
      <div ref={grid} className={`pool-grid n${Math.min(m.answers.length, 10)}`}>
        {order.map((a) => {
          const i = m.answers.indexOf(a);
          const r = reveal ? m.results!.find((x) => x.answerId === a.id) : undefined;
          const author = r ? byId.get(r.playerId) : undefined;
          const votes = r ? r.votes + r.audienceVotes : 0;
          return (
            <Win key={a.id} title={`${bonus ? 'question' : 'answer'}_${LETTERS[i]}.txt`} color="lilac" className={`pool-card ${r?.sweep ? 'top' : ''}`}>
              <div className="pool-text">
                {bonus ? 'Q: ' : ''}
                <AnswerText text={a.text} />
              </div>
              {r && (
                <div className="author">
                  {author && <AvatarIcon avatar={author.avatar} size={44} />}
                  <span>{author?.name ?? 'Someone who left'}</span>
                  <span className="pool-votes">
                    {votes} vote{votes === 1 ? '' : 's'}
                  </span>
                  <span className="pts">+{r.points.toLocaleString()}</span>
                  {r.sweep && <span className="tag sweep">BEST!</span>}
                </div>
              )}
            </Win>
          );
        })}
      </div>
      {!reveal && (
        <div className="votes-in">
          {m.votesIn} / {m.votersExpected} voted · {g.votesPerVoter > 1 ? `${g.votesPerVoter} votes each, ` : ''}vote on your phone
        </div>
      )}
    </div>
  );
}

/** Unlimited mode: after each round the host picks what happens next. */
function ContinueDialog({ onControl, round }: { onControl: (a: HostControlAction) => void; round: number }) {
  const win = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (win.current) winPop(win.current);
    audio.sfx('ui_window_open');
  }, []);
  return (
    <Win ref={win} title="continue.exe — Question" color="yellow" className="continue-dialog">
      <div className="dialog-row">
        <div className="dialog-icon">?</div>
        <div>
          <div className="dialog-title">That was round {round}. Keep going?</div>
          <div className="dialog-sub">Another main round, or wrap it up with the grand finale.</div>
        </div>
      </div>
      <div className="dialog-buttons">
        <button className="primary" onClick={() => onControl('anotherRound')}>
          Another round
        </button>
        <button onClick={() => onControl('toFinale')}>Grand finale</button>
      </div>
    </Win>
  );
}

/** The host's way out: skip a phase, or end the game cleanly. */
/** Matches the server's HIDDEN_ANSWER. */
const HIDDEN = '[answer hidden]';

function HostMenu({
  g,
  onSkip,
  onControl,
  onHide,
}: {
  g: GameView;
  onSkip: () => void;
  onControl: (a: HostControlAction) => void;
  onHide: (answerId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const act = (a: HostControlAction) => {
    audio.sfx('ui_click');
    onControl(a);
    setOpen(false);
    setConfirmEnd(false);
  };
  const inFinal = g.roundKind === 'final';
  const onScreen = (g.phase === 'voting' || g.phase === 'reveal') && g.matchup ? g.matchup.answers.filter((a) => a.text !== HIDDEN) : [];
  return (
    <div className="host-controls">
      {open && (
        <Win title="game_menu" color="ink" className="host-menu">
          {onScreen.map((a) => (
            <button
              key={a.id}
              className="hide-answer"
              onClick={() => {
                audio.sfx('ui_click');
                onHide(a.id);
                setOpen(false);
              }}
            >
              🙈 Hide “{a.text.length > 28 ? `${a.text.slice(0, 27)}…` : a.text}”
            </button>
          ))}
          {!inFinal && (
            <button onClick={() => act(g.endAfterRound ? 'cancelEndAfterRound' : 'endAfterRound')}>
              {g.endAfterRound ? '✓ Ending after this round (undo)' : 'End after this round'}
            </button>
          )}
          {!inFinal && <button onClick={() => act('skipToFinal')}>Skip to final</button>}
          <button className={confirmEnd ? 'danger' : ''} onClick={() => (confirmEnd ? act('endNow') : setConfirmEnd(true))}>
            {confirmEnd ? 'Really end now?' : 'End now'}
          </button>
        </Win>
      )}
      <button
        className="ghost"
        onClick={() => {
          setOpen((o) => !o);
          setConfirmEnd(false);
        }}
      >
        Menu
      </button>
      {!g.awaitingHost && (
        <button className="ghost" onClick={onSkip}>
          Skip ▸
        </button>
      )}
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
