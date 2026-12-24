import type { ThemePack } from '../ai/assistant';
import type { Avatar, Role, RoomSettings } from '@zinger/shared';
import type { GameSnapshot } from '../game/game';

export interface PlayerRow {
  id: string;
  name: string;
  avatar: Avatar;
  role: Role;
  isBot: boolean;
  deviceHash: string;
  joinedAt: number;
}

/** Everything needed to rebuild a room + game after a server restart. */
export interface RoomSnapshot {
  v: 1;
  code: string;
  joinUrl: string;
  settings: RoomSettings;
  players: PlayerRow[];
  usedPrompts: string[];
  /** Prompts players wrote for this game (lobby + write-your-own). */
  roomPrompts?: RoomPrompt[];
  /** What Claude made for a themed game, so a resumed game keeps its look and voice. */
  theme?: ThemePack | null;
  game: GameSnapshot;
}

/** A prompt a player wrote. */
export interface RoomPrompt {
  text: string;
  authorId: string | null;
  authorName: string | null;
}

/** A saved prompt from the group's library (the Custom pack). */
export interface LibraryPrompt {
  text: string;
  authorName: string | null;
  rating: 'adult' | 'family';
}

export interface GameSummary {
  id: string;
  roomCode: string;
  status: 'active' | 'finished' | 'abandoned';
  createdAt: string;
  finishedAt: string | null;
  round: number;
  winnerName: string | null;
  players: { id: string; name: string; isBot: boolean; score: number | null; rank: number | null; avatar: Avatar }[];
}

export interface GameDetail extends GameSummary {
  matchups: {
    key: string;
    round: number;
    prompt: string;
    answers: { playerId: string; text: string; isSafety: boolean; votes: number; audienceVotes: number; points: number }[];
  }[];
}

/** Persistence for games. Every method may be slow or fail; callers go through WriteQueue. */
export interface Store {
  readonly kind: 'supabase' | 'memory';
  createGame(g: { id: string; roomCode: string; settings: RoomSettings; seed: number }): Promise<void>;
  saveSnapshot(gameId: string, s: { phase: string; round: number; snapshot: RoomSnapshot }): Promise<void>;
  upsertPlayers(gameId: string, players: PlayerRow[]): Promise<void>;
  insertMatchups(gameId: string, round: number, rows: { key: string; idx: number; prompt: string; players: string[]; kind?: string }[]): Promise<void>;
  insertAnswers(gameId: string, rows: { key: string; playerId: string; text: string; isSafety: boolean }[]): Promise<void>;
  insertVotes(gameId: string, key: string, rows: { voterId: string; targetId: string; isAudience: boolean }[]): Promise<void>;
  insertScoreEvents(
    gameId: string,
    rows: { playerId: string; round: number; key: string | null; points: number; reason: string; totalAfter: number }[],
  ): Promise<void>;
  finishGame(gameId: string, f: { winnerName: string | null; standings: { playerId: string; score: number; rank: number }[] }): Promise<void>;
  setStatus(gameId: string, status: 'abandoned' | 'finished'): Promise<void>;
  /** Add prompts to the group's library; duplicates (any case) are skipped. */
  addPrompts(rows: { text: string; authorName: string | null; rating: 'adult' | 'family'; roomCode: string; gameId: string | null }[]): Promise<void>;
  listPrompts(): Promise<LibraryPrompt[]>;
  loadResumable(maxAgeMs: number): Promise<{ id: string; snapshot: RoomSnapshot }[]>;
  listGames(limit: number): Promise<GameSummary[]>;
  getGame(id: string): Promise<GameDetail | null>;
}
