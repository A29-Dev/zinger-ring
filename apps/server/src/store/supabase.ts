import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { RoomSettings } from '@zinger/shared';
import type { GameDetail, GameSummary, LibraryPrompt, PlayerRow, RoomSnapshot, Store } from './types';

const check = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

/** Talks to the zinger_* tables with the service role key (server only). */
export class SupabaseStore implements Store {
  readonly kind = 'supabase' as const;
  private db: SupabaseClient;

  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async createGame(g: { id: string; roomCode: string; settings: RoomSettings; seed: number }) {
    check(await this.db.from('zinger_games').upsert({ id: g.id, room_code: g.roomCode, settings: g.settings, seed: g.seed }, { onConflict: 'id', ignoreDuplicates: true }));
  }

  async saveSnapshot(gameId: string, s: { phase: string; round: number; snapshot: RoomSnapshot }) {
    check(
      await this.db
        .from('zinger_games')
        .update({ phase: s.phase, round: s.round, snapshot: s.snapshot, updated_at: new Date().toISOString() })
        .eq('id', gameId),
    );
  }

  async upsertPlayers(gameId: string, players: PlayerRow[]) {
    if (!players.length) return;
    check(
      await this.db.from('zinger_players').upsert(
        players.map((p) => ({
          id: p.id,
          game_id: gameId,
          name: p.name,
          avatar: p.avatar,
          role: p.role,
          is_bot: p.isBot,
          device_hash: p.deviceHash,
          joined_at: new Date(p.joinedAt).toISOString(),
        })),
        { onConflict: 'id' },
      ),
    );
  }

  async addPrompts(rows: { text: string; authorName: string | null; rating: 'adult' | 'family'; roomCode: string; gameId: string | null }[]) {
    // One at a time: the unique index is on lower(text), which upsert cannot target.
    for (const r of rows) {
      const { error } = await this.db
        .from('zinger_prompts')
        .insert({ text: r.text, author_name: r.authorName, rating: r.rating, room_code: r.roomCode, game_id: r.gameId });
      if (error && (error as { code?: string }).code !== '23505') throw new Error(error.message);
    }
  }

  async listPrompts(): Promise<LibraryPrompt[]> {
    const rows = check(await this.db.from('zinger_prompts').select('text, author_name, rating').order('created_at').limit(5000)) as any[];
    return rows.map((r) => ({ text: r.text, authorName: r.author_name, rating: r.rating }));
  }

  async insertMatchups(gameId: string, round: number, rows: { key: string; idx: number; prompt: string; players: string[]; kind?: string }[]) {
    check(
      await this.db.from('zinger_matchups').upsert(
        rows.map((r) => ({
          game_id: gameId,
          key: r.key,
          round,
          kind: r.kind ?? 'main',
          idx: r.idx,
          prompt: r.prompt,
          players: r.players,
          player_a: r.players.length === 2 ? r.players[0] : null,
          player_b: r.players.length === 2 ? r.players[1] : null,
        })),
        { onConflict: 'game_id,key', ignoreDuplicates: true },
      ),
    );
  }

  async insertAnswers(gameId: string, rows: { key: string; playerId: string; text: string; isSafety: boolean }[]) {
    if (!rows.length) return;
    check(
      await this.db.from('zinger_answers').upsert(
        rows.map((r) => ({ game_id: gameId, matchup_key: r.key, player_id: r.playerId, text: r.text, is_safety: r.isSafety })),
        { onConflict: 'game_id,matchup_key,player_id', ignoreDuplicates: true },
      ),
    );
  }

  async insertVotes(gameId: string, key: string, rows: { voterId: string; targetId: string; isAudience: boolean }[]) {
    if (!rows.length) return;
    check(
      await this.db.from('zinger_votes').upsert(
        rows.map((r, i) => ({
          game_id: gameId,
          matchup_key: key,
          voter_id: r.voterId,
          // The final lets one voter cast several votes: number them per voter.
          slot: rows.slice(0, i).filter((x) => x.voterId === r.voterId).length,
          target_player_id: r.targetId,
          is_audience: r.isAudience,
        })),
        { onConflict: 'game_id,matchup_key,voter_id,slot', ignoreDuplicates: true },
      ),
    );
  }

  async insertScoreEvents(
    gameId: string,
    rows: { playerId: string; round: number; key: string | null; points: number; reason: string; totalAfter: number }[],
  ) {
    if (!rows.length) return;
    check(
      await this.db.from('zinger_score_events').insert(
        rows.map((r) => ({ game_id: gameId, player_id: r.playerId, round: r.round, matchup_key: r.key, points: r.points, reason: r.reason, total_after: r.totalAfter })),
      ),
    );
  }

  async finishGame(gameId: string, f: { winnerName: string | null; standings: { playerId: string; score: number; rank: number }[] }) {
    const now = new Date().toISOString();
    check(await this.db.from('zinger_games').update({ status: 'finished', winner_name: f.winnerName, finished_at: now, updated_at: now }).eq('id', gameId));
    for (const s of f.standings) {
      check(await this.db.from('zinger_players').update({ final_score: s.score, final_rank: s.rank }).eq('id', s.playerId));
    }
  }

  async setStatus(gameId: string, status: 'abandoned' | 'finished') {
    check(await this.db.from('zinger_games').update({ status, updated_at: new Date().toISOString() }).eq('id', gameId));
  }

  async loadResumable(maxAgeMs: number) {
    const since = new Date(Date.now() - maxAgeMs).toISOString();
    const rows = check(
      await this.db.from('zinger_games').select('id, snapshot').eq('status', 'active').gte('updated_at', since).not('snapshot', 'is', null),
    ) as { id: string; snapshot: RoomSnapshot }[];
    return rows;
  }

  private toSummary(g: any): GameSummary {
    return {
      id: g.id,
      roomCode: g.room_code,
      status: g.status,
      createdAt: g.created_at,
      finishedAt: g.finished_at,
      round: g.round,
      winnerName: g.winner_name,
      players: (g.zinger_players ?? [])
        .filter((p: any) => p.role === 'player')
        .map((p: any) => ({ id: p.id, name: p.name, isBot: p.is_bot, score: p.final_score, rank: p.final_rank, avatar: p.avatar }))
        .sort((a: any, b: any) => (a.rank ?? 99) - (b.rank ?? 99)),
    };
  }

  async listGames(limit: number) {
    const rows = check(
      await this.db
        .from('zinger_games')
        .select('id, room_code, status, created_at, finished_at, round, winner_name, zinger_players(id, name, is_bot, role, final_score, final_rank, avatar)')
        .order('created_at', { ascending: false })
        .limit(limit),
    );
    return (rows as any[]).map((g) => this.toSummary(g));
  }

  async getGame(id: string): Promise<GameDetail | null> {
    const g = check(
      await this.db
        .from('zinger_games')
        .select('id, room_code, status, created_at, finished_at, round, winner_name, zinger_players(id, name, is_bot, role, final_score, final_rank, avatar)')
        .eq('id', id)
        .maybeSingle(),
    );
    if (!g) return null;
    const [matchups, answers, votes, scores] = await Promise.all([
      this.db.from('zinger_matchups').select('*').eq('game_id', id).order('round').order('idx'),
      this.db.from('zinger_answers').select('*').eq('game_id', id),
      this.db.from('zinger_votes').select('*').eq('game_id', id),
      this.db.from('zinger_score_events').select('*').eq('game_id', id),
    ]).then((rs) => rs.map((r) => check(r) as any[]));
    return {
      ...this.toSummary(g),
      matchups: matchups.map((m) => ({
        key: m.key,
        round: m.round,
        kind: m.kind ?? 'main',
        prompt: m.prompt,
        answers: ((m.players as string[] | null) ?? [m.player_a, m.player_b]).map((pid: string) => {
          const a = answers.find((x) => x.matchup_key === m.key && x.player_id === pid);
          const vs = votes.filter((v) => v.matchup_key === m.key && v.target_player_id === pid);
          return {
            playerId: pid,
            text: a?.text ?? '',
            isSafety: a?.is_safety ?? false,
            votes: vs.filter((v) => !v.is_audience).length,
            audienceVotes: vs.filter((v) => v.is_audience).length,
            points: scores.filter((s) => s.matchup_key === m.key && s.player_id === pid).reduce((n, s) => n + s.points, 0),
          };
        }),
      })),
    };
  }
}
