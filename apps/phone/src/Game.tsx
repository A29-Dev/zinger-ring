import { useEffect, useState } from 'react';
import { ANSWER_MAX, HOT_SEAT_MAX, type RoomState, type YouView } from '@zinger/shared';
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
    case 'roundIntro':
      body = <Info big={`Round ${g.round}`} small={g.multiplier > 1 ? `Points ×${g.multiplier}` : 'Get your thinking cap on'} />;
      break;
    case 'writing':
      body = you?.role === 'player' ? <Writing you={you} /> : <Info big="Players are writing…" small="You'll vote in a moment" />;
      break;
    case 'voting':
      body = <Voting room={room} you={you} />;
      break;
    case 'reveal':
      body = <Info big="Eyes on the screen!" small={you?.role === 'player' ? `You have ${myScore.toLocaleString()} points` : ''} />;
      break;
    case 'scores':
      body = <Info big="Scores!" small={you?.role === 'player' ? `You have ${myScore.toLocaleString()} points` : ''} />;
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
  const title = hotSeat ? 'HOT_SEAT.EXE' : g.phase === 'writing' ? 'answer.txt' : g.phase === 'voting' ? 'vote.exe' : 'zinger_ring.exe';
  return (
    <section className={`card game ${hotSeat ? 'hot' : ''}`} data-title={title}>
      {hotSeat ? <Timer deadline={hotSeat.deadline} offset={offset} /> : (g.phase === 'writing' || g.phase === 'voting') && <Timer deadline={g.deadline} offset={offset} />}
      {body}
      {g.held && !hotSeat && g.phase !== 'writing' && <p className="mc-talking">🎙️ The MC has the mic…</p>}
    </section>
  );
}

function HotSeat({ question, kind }: { question: string; kind: 'word' | 'opinion' }) {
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
      <p className="count hot-label">⚠ You're in the hot seat!</p>
      <p className="prompt">{question}</p>
      <input
        value={text}
        maxLength={kind === 'word' ? 24 : HOT_SEAT_MAX}
        placeholder={kind === 'word' ? 'One word…' : 'Be honest…'}
        autoFocus
        enterKeyHint="send"
        onChange={(e) => setText(kind === 'word' ? e.target.value.replace(/\s+/g, '') : e.target.value)}
      />
      {error && <p className="error">{error}</p>}
      <button className="big" disabled={!text.trim() || sent}>
        {sent ? 'Sent!' : 'Say it'}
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

function Writing({ you }: { you: YouView }) {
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
      <p className="count">
        Prompt {done + 1} of {you.prompts.length}
      </p>
      <p className="prompt">{next.text}</p>
      <textarea
        value={text}
        maxLength={ANSWER_MAX}
        rows={3}
        placeholder="Your answer"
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
  return (
    <div className="voting">
      <p className="prompt small">{m.prompt}</p>
      {m.answers.map((a, i) => (
        <button
          key={a.id}
          className={`vote-btn v${i} ${you.votedFor === a.id ? 'picked' : ''} ${you.votedFor && you.votedFor !== a.id ? 'faded' : ''}`}
          onClick={() => {
            vibrate(35);
            socket.emit('player:vote', { answerId: a.id });
          }}
        >
          {a.text}
        </button>
      ))}
      <p className="hint">{you.votedFor ? 'Vote locked in (tap the other to change it)' : you.role === 'audience' ? 'Audience vote' : 'Tap the funnier one'}</p>
    </div>
  );
}

function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
