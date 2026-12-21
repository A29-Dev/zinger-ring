import { useEffect, useState } from 'react';
import type { Avatar } from '@zinger/shared';
import { AvatarIcon } from '../components/Avatar';

type Summary = {
  id: string;
  roomCode: string;
  status: 'active' | 'finished' | 'abandoned';
  createdAt: string;
  finishedAt: string | null;
  round: number;
  winnerName: string | null;
  players: { id: string; name: string; isBot: boolean; score: number | null; rank: number | null; avatar: Avatar }[];
};
type Detail = Summary & {
  matchups: { key: string; round: number; prompt: string; answers: { playerId: string; text: string; isSafety: boolean; votes: number; audienceVotes: number; points: number }[] }[];
};

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function History({ serverUrl, hostToken, onBack }: { serverUrl: string; hostToken: string; onBack: () => void }) {
  const [games, setGames] = useState<Summary[] | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState('');

  const get = async <T,>(path: string): Promise<T> => {
    const r = await fetch(`${serverUrl}${path}`, { headers: { authorization: `Bearer ${hostToken}` } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? r.statusText);
    return r.json();
  };

  useEffect(() => {
    get<Summary[]>('/api/history').then(setGames, (e) => setError(e.message));
  }, []);

  if (detail) {
    const names = new Map(detail.players.map((p) => [p.id, p.name]));
    const rounds = [...new Set(detail.matchups.map((m) => m.round))];
    return (
      <div className="history">
        <div className="history-head">
          <button className="ghost" onClick={() => setDetail(null)}>◂ Back</button>
          <h2>
            {when(detail.createdAt)} · {detail.roomCode}
          </h2>
        </div>
        <div className="history-scroll">
          <div className="standings">
            {detail.players.map((p) => (
              <div key={p.id} className="standing">
                <span className="rank">{p.rank ?? '–'}</span>
                <AvatarIcon avatar={p.avatar} size={48} />
                <span className="sname">{p.name}</span>
                <span className="sscore">{(p.score ?? 0).toLocaleString()}</span>
              </div>
            ))}
          </div>
          {rounds.map((r) => (
            <div key={r} className="h-round">
              <h3>Round {r}</h3>
              {detail.matchups
                .filter((m) => m.round === r)
                .map((m) => {
                  const best = Math.max(...m.answers.map((a) => a.points));
                  return (
                    <div key={m.key} className="h-matchup">
                      <div className="h-prompt">{m.prompt}</div>
                      {m.answers.map((a) => (
                        <div key={a.playerId} className={`h-answer ${a.points === best && best > 0 ? 'win' : ''}`}>
                          <span className="h-text">
                            “{a.text}”{a.isSafety && <em> (safety)</em>}
                          </span>
                          <span className="h-who">{names.get(a.playerId) ?? '?'}</span>
                          <span className="h-votes">{a.votes + a.audienceVotes} vote{a.votes + a.audienceVotes === 1 ? "" : "s"}</span>
                          <span className="h-pts">+{a.points}</span>
                        </div>
                      ))}
                    </div>
                  );
                })}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="history">
      <div className="history-head">
        <button className="ghost" onClick={onBack}>◂ Back</button>
        <h2>Game history</h2>
      </div>
      {error && <p className="err">{error}</p>}
      {!games && !error && <p className="muted">Loading…</p>}
      {games?.length === 0 && <p className="muted">No games yet. Go make some memories.</p>}
      <div className="history-scroll">
        {games?.map((g) => (
          <button key={g.id} className="h-row" onClick={() => get<Detail>(`/api/history/${g.id}`).then(setDetail, (e) => setError(e.message))}>
            <span className="h-when">{when(g.createdAt)}</span>
            <span className={`h-status ${g.status}`}>{g.status === 'finished' ? `${g.winnerName ?? '?'} won` : g.status === 'active' ? 'In progress' : 'Unfinished'}</span>
            <span className="h-players">
              {g.players.map((p) => p.name).join(', ')}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
