import { useEffect, useState } from 'react';
import { ANSWER_MAX, answerParts, FINAL_MAX_PER_ANSWER, HOT_SEAT_MAX, PROMPT_MAX, PROMPTS_EACH, type HotSeatKind, type RoomState, type RoundKind, type YouView } from '@zinger/shared';
import { socket, vibrate } from './socket';
import { Timer } from './Timer';

const draftKey = (id: string) => `zr.draft.${id}`;

export function GameScreen({ room, you, offset }: { room: RoomState; you: YouView | null; offset: number }) {
  const g = room.game!;
  const myScore = you ? g.scores[you.playerId] ?? 0 : 0;

  // Buzz when something needs this player's attention.
  const needsMe = !!you && ((g.phase === 'writing' && you.prompts.some((p) => !p.answered)) || (you.canVote && !you.votedFor));
  useEffect(() => {
    if (needsMe) vibrate([30, 60, 30]);
  }, [needsMe, g.phase, g.matchup?.index]);
  const hotSeat = you?.hotSeat ?? null;
  useEffect(() => {
    if (hotSeat) vibrate([80, 60, 80, 60, 80]);
  }, [hotSeat?.question]);

  let body: JSX.Element;
  switch (g.phase) {
    case 'promptWriting':
      body =
        you?.role === 'player' ? (
          you.promptsToWrite > 0 ? (
            <PromptWriter
              heading={`Prompt ${PROMPTS_EACH - you.promptsToWrite + 1} of ${PROMPTS_EACH}`}
              hint="Write a prompt your friends have to answer"
            />
          ) : (
            <Info big="Nice!" small="Waiting for everyone else to finish their prompts…" />
          )
        ) : (
          <Info big="Players are writing prompts…" small="The game starts in a moment" />
        );
      break;
    case 'roundIntro':
      body =
        g.roundKind === 'bonus' ? (
          <Info big="Backwards!" small="You get the answer. Write the question." />
        ) : g.roundKind === 'final' ? (
          <Info big="The Final" small="One prompt, three votes each, huge points" />
        ) : (
          <Info big={`Round ${g.mainRound}`} small={g.multiplier > 1 ? `Points ×${g.multiplier}` : room.theme?.look?.tagline || 'Get your thinking cap on'} />
        );
      break;
    case 'writing':
      body = you?.role === 'player' ? <Writing you={you} kind={g.roundKind} voiced={room.settings.narrator} /> : <Info big="Players are writing…" small="You'll vote in a moment" />;
      break;
    case 'voting':
      body = <Voting room={room} you={you} />;
      break;
    case 'reveal':
      body = <Info big="Eyes on the screen!" small={you?.role === 'player' ? `You have ${myScore.toLocaleString()} points` : ''} />;
      break;
    case 'scores':
      body = g.awaitingHost ? (
        <Info big="Another round?" small="The host is deciding…" />
      ) : (
        <Info big="Scores!" small={you?.role === 'player' ? `You have ${myScore.toLocaleString()} points` : ''} />
      );
      break;
    case 'gameOver': {
      const ranked = Object.entries(g.scores).sort((a, b) => b[1] - a[1]);
      const place = you ? ranked.findIndex(([id]) => id === you.playerId) + 1 : 0;
      body =
        you?.role === 'player' && place > 0 ? (
          <Info big={place === 1 ? 'You won!' : `You came ${ordinal(place)}`} small={`${myScore.toLocaleString()} points`} />
        ) : (
          <Info big="Game over!" small="Thanks for watching" />
        );
      break;
    }
  }

  if (hotSeat) body = <HotSeat question={hotSeat.question} kind={hotSeat.kind} />;
  const title = hotSeat ? (hotSeat.kind === 'plea' ? 'COMEDY_COURT.EXE' : 'HOT_SEAT.EXE') : g.phase === 'promptWriting' ? 'prompts.txt' : g.phase === 'writing' ? 'answer.txt' : g.phase === 'voting' ? 'vote.exe' : 'zinger_ring.exe';
  return (
    <section className={`card game ${hotSeat ? 'hot' : ''}`} data-title={title}>
      {hotSeat ? <Timer deadline={hotSeat.deadline} offset={offset} /> : (g.phase === 'writing' || g.phase === 'voting' || g.phase === 'promptWriting') && <Timer deadline={g.deadline} offset={offset} />}
      {body}
      {g.held && !hotSeat && g.phase !== 'writing' && <p className="mc-talking">🎙️ The MC has the mic…</p>}
    </section>
  );
}

function HotSeat({ question, kind }: { question: string; kind: HotSeatKind }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const submit = () => {
    if (!text.trim() || sent) return;
    setSent(true);
    socket.emit('player:hotSeat', { text }, (r) => {
      if (r.ok) vibrate(25);
      else {
        setSent(false);
        setError(r.error);
      }
    });
  };
  return (
    <form
      className="writing"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p className="count hot-label">{kind === 'plea' ? '⚖️ Comedy Court: you stand accused!' : "⚠ You're in the hot seat!"}</p>
      <p className="prompt">{question}</p>
      <input
        value={text}
        maxLength={kind === 'word' ? 24 : HOT_SEAT_MAX}
        placeholder={kind === 'word' ? 'One word…' : kind === 'plea' ? 'Your plea…' : 'Be honest…'}
        autoFocus
        enterKeyHint="send"
        onChange={(e) => setText(kind === 'word' ? e.target.value.replace(/\s+/g, '') : e.target.value)}
      />
      {error && <p className="error">{error}</p>}
      <button className="big" disabled={!text.trim() || sent}>
        {sent ? 'Sent!' : kind === 'plea' ? 'Enter plea' : 'Say it'}
      </button>
    </form>
  );
}

function Info({ big, small }: { big: string; small?: string }) {
  return (
    <div className="info">
      <p className="info-big">{big}</p>
      {small && <p className="info-small">{small}</p>}
    </div>
  );
}

/** Write a prompt for the group (lobby, or the write-your-own phase). */
export function PromptWriter({ heading, hint, onAdded }: { heading?: string; hint?: string; onAdded?: (mine: number) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const submit = () => {
    if (!text.trim() || sending) return;
    setSending(true);
    socket.emit('player:prompt', { text }, (r) => {
      setSending(false);
      if (r.ok) {
        setText('');
        setError('');
        vibrate(25);
        onAdded?.(r.data.mine);
      } else setError(r.error);
    });
  };
  return (
    <form
      className="writing"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {heading && <p className="count">{heading}</p>}
      {hint && <p className="status">{hint}</p>}
      <textarea
        value={text}
        maxLength={PROMPT_MAX}
        rows={3}
        placeholder="e.g. The worst thing to find in your sandwich"
        enterKeyHint="send"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <p className="chars">{PROMPT_MAX - text.length}</p>
      {error && <p className="error">{error}</p>}
      <button className="big" disabled={!text.trim() || sending}>
        Add prompt
      </button>
    </form>
  );
}

/** An answer, with any [directions] for the voice shown as stage directions. */
function AnswerText({ text }: { text: string }) {
  if (text === '[answer hidden]') return <>{text}</>;
  return <>{answerParts(text).map((p, i) => (p.direction ? <i key={i} className="direction">{p.text}</i> : <span key={i}>{p.text}</span>))}</>;
}

function Writing({ you, kind, voiced }: { you: YouView; kind: RoundKind; voiced: boolean }) {
  const next = you.prompts.find((p) => !p.answered);
  const done = you.prompts.filter((p) => p.answered).length;
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    setText(next ? localStorage.getItem(draftKey(next.id)) ?? '' : '');
    setError('');
  }, [next?.id]);

  if (!next) return <Info big="Done!" small="Waiting for everyone else…" />;

  const submit = () => {
    if (!text.trim() || sending) return;
    setSending(true);
    socket.emit('player:answer', { promptId: next.id, text }, (r) => {
      setSending(false);
      if (r.ok) {
        localStorage.removeItem(draftKey(next.id));
        vibrate(25);
      } else setError(r.error);
    });
  };

  return (
    <form
      className="writing"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {kind === 'bonus' ? (
        <>
          <p className="count">The answer is…</p>
          <p className="prompt">“{next.text}”</p>
          <p className="count">What was the question?</p>
        </>
      ) : (
        <>
          <p className="count">{kind === 'final' ? 'Final prompt' : `Prompt ${done + 1} of ${you.prompts.length}`}</p>
          <p className="prompt">{next.text}</p>
        </>
      )}
      <textarea
        value={text}
        maxLength={ANSWER_MAX}
        rows={3}
        placeholder={kind === 'bonus' ? 'Your question' : 'Your answer'}
        autoFocus
        enterKeyHint="send"
        onChange={(e) => {
          setText(e.target.value);
          localStorage.setItem(draftKey(next.id), e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <p className="chars">{ANSWER_MAX - text.length}</p>
      {voiced && <p className="tip">🎭 Direct the voice with brackets: <b>[whispers]</b> <b>[angry pirate]</b></p>}
      {error && <p className="error">{error}</p>}
      <button className="big" disabled={!text.trim() || sending}>
        Send it
      </button>
    </form>
  );
}

function Voting({ room, you }: { room: RoomState; you: YouView | null }) {
  const m = room.game!.matchup;
  if (!m || !you) return <Info big="Eyes on the screen!" />;
  if (you.inMatchup) return <Info big="That's you up there!" small="Sit tight while they vote" />;
  if (!you.canVote) return <Info big="Eyes on the screen!" />;
  if (room.game!.votesPerVoter > 1) return <FinalVoting room={room} you={you} />;
  const pool = room.game!.roundKind !== 'main';
  return (
    <div className="voting">
      <p className="prompt small">{pool && room.game!.roundKind === 'bonus' ? `A: “${m.prompt}”` : m.prompt}</p>
      {m.answers.map((a, i) => (
        <button
          key={a.id}
          disabled={a.id === you.ownAnswerId}
          className={`vote-btn v${pool ? 'p' : i} ${a.id === you.ownAnswerId ? 'own' : ''} ${you.votedFor === a.id ? 'picked' : ''} ${you.votedFor && you.votedFor !== a.id ? 'faded' : ''}`}
          onClick={() => {
            vibrate(35);
            socket.emit('player:vote', { answerId: a.id });
          }}
        >
          <AnswerText text={a.text} />
          {a.id === you.ownAnswerId && <small> (yours)</small>}
        </button>
      ))}
      <p className="hint">
        {you.votedFor
          ? `Vote locked in (tap ${pool ? 'another' : 'the other'} to change it)`
          : you.role === 'audience'
            ? 'Audience vote'
            : pool
              ? 'Tap your favourite'
              : 'Tap the funnier one'}
      </p>
    </div>
  );
}

/** Final round: hand out 3 votes, at most 2 on one answer, then lock them in. */
function FinalVoting({ room, you }: { room: RoomState; you: YouView }) {
  const g = room.game!;
  const m = g.matchup!;
  const total = g.votesPerVoter;
  const [picks, setPicks] = useState<string[]>(you.votes);
  const [error, setError] = useState('');
  const locked = you.votes.length > 0 && you.votes.length === picks.length && you.votes.every((v, i) => v === picks[i]);
  const count = (id: string) => picks.filter((p) => p === id).length;

  const tap = (id: string) => {
    setError('');
    vibrate(20);
    const n = count(id);
    // Tap adds a vote; a third tap (or no votes left) takes this answer's votes back.
    if (n >= FINAL_MAX_PER_ANSWER || (picks.length >= total && n > 0)) setPicks(picks.filter((p) => p !== id));
    else if (picks.length < total) setPicks([...picks, id]);
  };
  const lock = () => {
    socket.emit('player:votes', { answerIds: picks }, (r) => {
      if (r.ok) vibrate([30, 40, 30]);
      else setError(r.error);
    });
  };

  return (
    <div className="voting final">
      <p className="prompt small">{m.prompt}</p>
      <p className="hint">
        {total - picks.length > 0 ? `${total - picks.length} vote${total - picks.length === 1 ? '' : 's'} left` : 'All votes placed'} · max{' '}
        {FINAL_MAX_PER_ANSWER} per answer
      </p>
      {m.answers.map((a) => {
        const n = count(a.id);
        const own = a.id === you.ownAnswerId;
        return (
          <button key={a.id} disabled={own} className={`vote-btn vp ${own ? 'own' : ''} ${n ? 'picked' : ''}`} onClick={() => tap(a.id)}>
            <AnswerText text={a.text} />
            {own && <small> (yours)</small>}
            {n > 0 && <span className="pips">{'●'.repeat(n)}</span>}
          </button>
        );
      })}
      {error && <p className="error">{error}</p>}
      <button className="big" disabled={!picks.length || locked} onClick={lock}>
        {locked ? 'Locked in ✓' : 'Lock in votes'}
      </button>
    </div>
  );
}

function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
