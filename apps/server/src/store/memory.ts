import type { RoomSettings } from '@zinger/shared';
import type { GameDetail, GameSummary, LibraryPrompt, PlayerRow, RoomSnapshot, Store } from './types';

interface MemGame {
  id: string;
  roomCode: string;
  settings: RoomSettings;
  status: 'active' | 'finished' | 'abandoned';
  phase: string;
  round: number;
  snapshot: RoomSnapshot | null;
  winnerName: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  players: Map<string, PlayerRow & { score: number | null; rank: number | null }>;
  matchups: Map<string, { round: number; prompt: string; players: string[] }>;
  answers: { key: string; playerId: string; text: string; isSafety: boolean }[];
  votes: { key: string; voterId: string; targetId: string; isAudience: boolean }[];
  scoreEvents: { playerId: string; key: string | null; points: number }[];
}

/** In-process store for tests and for running without Supabase configured. */
export class MemoryStore implements Store {
  readonly kind = 'memory' as const;
  readonly games = new Map<string, MemGame>();

  private g(id: string) {
    const g = this.games.get(id);
    if (!g) throw new Error(`no game ${id}`);
    return g;
  }

  async createGame(x: { id: string; roomCode: string; settings: RoomSettings; seed: number }) {
    this.games.set(x.id, {
      id: x.id,
      roomCode: x.roomCode,
      settings: x.settings,
      status: 'active',
      phase: 'lobby',
      round: 0,
      snapshot: null,
      winnerName: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      finishedAt: null,
      players: new Map(),
      matchups: new Map(),
      answers: [],
      votes: [],
      scoreEvents: [],
    });
  }
  async saveSnapshot(id: string, s: { phase: string; round: number; snapshot: RoomSnapshot }) {
    Object.assign(this.g(id), { phase: s.phase, round: s.round, snapshot: structuredClone(s.snapshot), updatedAt: Date.now() });
  }
  async upsertPlayers(id: string, players: PlayerRow[]) {
    const g = this.g(id);
    for (const p of players) g.players.set(p.id, { ...p, score: g.players.get(p.id)?.score ?? null, rank: g.players.get(p.id)?.rank ?? null });
  }
  readonly prompts: LibraryPrompt[] = [];
  async addPrompts(rows: { text: string; authorName: string | null; rating: 'adult' | 'family' }[]) {
    for (const r of rows)
      if (!this.prompts.some((p) => p.text.toLowerCase() === r.text.toLowerCase()))
        this.prompts.push({ text: r.text, authorName: r.authorName, rating: r.rating });
  }
  async listPrompts() {
    return [...this.prompts];
  }

  async insertMatchups(id: string, round: number, rows: { key: string; idx: number; prompt: string; players: string[]; kind?: string }[]) {
    for (const r of rows) this.g(id).matchups.set(r.key, { round, prompt: r.prompt, players: r.players });
  }
  async insertAnswers(id: string, rows: { key: string; playerId: string; text: string; isSafety: boolean }[]) {
    this.g(id).answers.push(...rows);
  }
  async insertVotes(id: string, key: string, rows: { voterId: string; targetId: string; isAudience: boolean }[]) {
    this.g(id).votes.push(...rows.map((r) => ({ ...r, key })));
  }
  async insertScoreEvents(id: string, rows: { playerId: string; round: number; key: string | null; points: number; reason: string; totalAfter: number }[]) {
    this.g(id).scoreEvents.push(...rows);
  }
  async finishGame(id: string, f: { winnerName: string | null; standings: { playerId: string; score: number; rank: number }[] }) {
    const g = this.g(id);
    g.status = 'finished';
    g.winnerName = f.winnerName;
    g.finishedAt = Date.now();
    for (const s of f.standings) {
      const p = g.players.get(s.playerId);
      if (p) Object.assign(p, { score: s.score, rank: s.rank });
    }
  }
  async setStatus(id: string, status: 'abandoned' | 'finished') {
    this.g(id).status = status;
  }
  async loadResumable(maxAgeMs: number) {
    return [...this.games.values()]
      .filter((g) => g.status === 'active' && g.snapshot && Date.now() - g.updatedAt <= maxAgeMs)
      .map((g) => ({ id: g.id, snapshot: structuredClone(g.snapshot!) }));
  }
  private summary(g: MemGame): GameSummary {
    return {
      id: g.id,
      roomCode: g.roomCode,
      status: g.status,
      createdAt: new Date(g.createdAt).toISOString(),
      finishedAt: g.finishedAt ? new Date(g.finishedAt).toISOString() : null,
      round: g.round,
      winnerName: g.winnerName,
      players: [...g.players.values()]
        .filter((p) => p.role === 'player')
        .map((p) => ({ id: p.id, name: p.name, isBot: p.isBot, score: p.score, rank: p.rank, avatar: p.avatar }))
        .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)),
    };
  }
  async listGames(limit: number) {
    return [...this.games.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit).map((g) => this.summary(g));
  }
  async getGame(id: string): Promise<GameDetail | null> {
    const g = this.games.get(id);
    if (!g) return null;
    return {
      ...this.summary(g),
      matchups: [...g.matchups].map(([key, m]) => ({
        key,
        round: m.round,
        prompt: m.prompt,
        answers: m.players.map((pid) => {
          const a = g.answers.find((x) => x.key === key && x.playerId === pid);
          const vs = g.votes.filter((v) => v.key === key && v.targetId === pid);
          return {
            playerId: pid,
            text: a?.text ?? '',
            isSafety: a?.isSafety ?? false,
            votes: vs.filter((v) => !v.isAudience).length,
            audienceVotes: vs.filter((v) => v.isAudience).length,
            points: g.scoreEvents.filter((e) => e.key === key && e.playerId === pid).reduce((n, e) => n + e.points, 0),
          };
        }),
      })),
    };
  }
}
