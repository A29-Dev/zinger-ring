import { z } from 'zod';
import { DEFAULT_MAX_PLAYERS, MAX_PLAYERS_LIMIT, MIN_PLAYERS, ROOM_CODE_LENGTH } from './constants';

export const RoomCode = z
  .string()
  .transform((s) => s.trim().toUpperCase())
  .pipe(z.string().length(ROOM_CODE_LENGTH).regex(/^[A-Z]+$/));

export const ContentRating = z.enum(['adult', 'family']);

export const RoomSettings = z.object({
  maxPlayers: z.number().int().min(MIN_PLAYERS).max(MAX_PLAYERS_LIMIT).default(DEFAULT_MAX_PLAYERS),
  audience: z.boolean().default(true),
  rating: ContentRating.default('adult'),
  mainRounds: z.union([z.number().int().min(1).max(10), z.literal('unlimited')]).default(3),
  answerSeconds: z.number().int().min(20).max(300).default(90),
  voteSeconds: z.number().int().min(5).max(60).default(20),
  events: z.boolean().default(true),
});
export type RoomSettings = z.infer<typeof RoomSettings>;

/** Avatar: a preset id + colour for now; drawn avatars come in a later phase. */
export const Avatar = z.object({
  preset: z.string().max(32),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});
export type Avatar = z.infer<typeof Avatar>;

export const Phase = z.enum(['lobby', 'playing', 'ended']);
export type Phase = z.infer<typeof Phase>;

export const PublicPlayer = z.object({
  id: z.string(),
  name: z.string(),
  avatar: Avatar,
  isVip: z.boolean(),
  connected: z.boolean(),
});
export type PublicPlayer = z.infer<typeof PublicPlayer>;

export const RoomState = z.object({
  code: z.string(),
  phase: Phase,
  settings: RoomSettings,
  players: z.array(PublicPlayer),
  audienceCount: z.number().int(),
  hostConnected: z.boolean(),
  joinUrl: z.string(),
});
export type RoomState = z.infer<typeof RoomState>;

export const Role = z.enum(['player', 'audience']);
export type Role = z.infer<typeof Role>;

// ---------- client -> server payloads ----------

export const HostCreateRoom = z.object({
  hostToken: z.string().min(1),
  settings: RoomSettings.partial().default({}),
});
export const HostResume = z.object({ hostToken: z.string().min(1), code: RoomCode });
export const HostKick = z.object({ playerId: z.string() });

export const PlayerJoin = z.object({
  code: RoomCode,
  name: z.string().max(64),
  avatar: Avatar,
  deviceToken: z.string().min(8).max(128),
});

// ---------- acks ----------

export type Ack<T> = { ok: true; data: T } | { ok: false; error: string };

export type HostRoomAck = Ack<{ code: string; joinUrl: string }>;
export type JoinAck = Ack<{ playerId: string; role: Role; code: string }>;

// ---------- socket.io event maps ----------

export interface ClientToServerEvents {
  'host:createRoom': (p: z.input<typeof HostCreateRoom>, ack: (r: HostRoomAck) => void) => void;
  'host:resume': (p: z.input<typeof HostResume>, ack: (r: HostRoomAck) => void) => void;
  'host:kick': (p: z.input<typeof HostKick>) => void;
  'host:startGame': () => void;
  'player:join': (p: z.input<typeof PlayerJoin>, ack: (r: JoinAck) => void) => void;
  'player:startGame': () => void;
}

export interface ServerToClientEvents {
  'room:state': (s: RoomState) => void;
  'you:kicked': () => void;
  'room:closed': (reason: string) => void;
}
