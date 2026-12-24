import { z } from 'zod';
import { RoomTheme, THEME_MAX } from './theme';
import { DEFAULT_MAX_PLAYERS, MAX_PLAYERS_LIMIT, MIN_PLAYERS, ROOM_CODE_LENGTH } from './constants';

export const RoomCode = z
  .string()
  .transform((s) => s.trim().toUpperCase())
  .pipe(z.string().length(ROOM_CODE_LENGTH).regex(/^[A-Z]+$/));

export const ContentRating = z.enum(['adult', 'family']);

/**
 * Where prompts come from. base = the built-in bank; writeYourOwn = everyone writes PROMPTS_EACH
 * at the start and the game plays through all of them; custom = every prompt this group has written.
 */
export const PromptPack = z.enum(['base', 'writeYourOwn', 'custom']);
export type PromptPack = z.infer<typeof PromptPack>;
export const PROMPTS_EACH = 5;
export const PROMPT_MIN = 3;
export const PROMPT_MAX = 100;

export const RoomSettings = z.object({
  maxPlayers: z.number().int().min(MIN_PLAYERS).max(MAX_PLAYERS_LIMIT).default(DEFAULT_MAX_PLAYERS),
  audience: z.boolean().default(true),
  rating: ContentRating.default('adult'),
  mainRounds: z.union([z.number().int().min(1).max(10), z.literal('unlimited')]).default(3),
  answerSeconds: z.number().int().min(20).max(300).default(90),
  voteSeconds: z.number().int().min(5).max(60).default(20),
  events: z.boolean().default(true),
  /** The live AI MC (Claude writes, ElevenLabs speaks). Off = silent classic mode. */
  narrator: z.boolean().default(true),
  /** After the main rounds: the Backwards round (see the answer, write the question). */
  bonusRound: z.boolean().default(true),
  /** Everyone answers one prompt and spreads votes: big points, then the winner. */
  finalRound: z.boolean().default(true),
  promptPack: PromptPack.default('base'),
  /** A theme for the whole game ("Harry Potter", "moral dilemmas"): prompts, MC and look. Empty = regular game. */
  theme: z
    .string()
    .transform((s) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, THEME_MAX))
    .default(''),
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

export const ANSWER_MAX = 80;

export const PublicPlayer = z.object({
  id: z.string(),
  name: z.string(),
  avatar: Avatar,
  isVip: z.boolean(),
  isBot: z.boolean(),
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
  /** Prompts players added for this game (lobby + prompt writing), by player id. */
  promptCounts: z.record(z.number().int()),
  /** Prompts in the group's saved library (the Custom pack), or null if unknown. */
  libraryCount: z.number().int().nullable(),
  /** Set in themed games. */
  theme: RoomTheme.nullable(),
  game: z.lazy(() => GameView).nullable(),
});
export type RoomState = z.infer<typeof RoomState>;

// ---------- game views ----------

export const GamePhase = z.enum(['promptWriting', 'roundIntro', 'writing', 'voting', 'reveal', 'scores', 'gameOver']);
export type GamePhase = z.infer<typeof GamePhase>;

export const RoundKind = z.enum(['main', 'bonus', 'final']);
export type RoundKind = z.infer<typeof RoundKind>;

/** Final round: each voter hands out this many votes, at most FINAL_MAX_PER_ANSWER on one answer. */
export const FINAL_VOTES = 3;
export const FINAL_MAX_PER_ANSWER = 2;

export const AnswerResult = z.object({
  answerId: z.string(),
  playerId: z.string(),
  votes: z.number().int(), // player votes
  audienceVotes: z.number().int(),
  share: z.number(), // 0..1 of the weighted vote
  points: z.number().int(),
  sweep: z.boolean(),
  isSafety: z.boolean(),
});
export type AnswerResult = z.infer<typeof AnswerResult>;

export const MatchupView = z.object({
  index: z.number().int(),
  count: z.number().int(),
  prompt: z.string(),
  answers: z.array(z.object({ id: z.string(), text: z.string() })),
  votesIn: z.number().int(),
  votersExpected: z.number().int(),
  /** Only present in the reveal phase: who wrote what and how the vote went. */
  results: z.array(AnswerResult).optional(),
});
export type MatchupView = z.infer<typeof MatchupView>;

export const GameView = z.object({
  phase: GamePhase,
  round: z.number().int(),
  /** main = head-to-head pairs; bonus = Backwards (one answer, write the question); final = everyone, one prompt. */
  roundKind: RoundKind,
  /** Main rounds played so far (bonus and final do not count). */
  mainRound: z.number().int(),
  totalRounds: z.union([z.number().int(), z.literal('unlimited')]),
  /** Unlimited mode: the scores screen waits for the host to choose another round or the finale. */
  awaitingHost: z.boolean(),
  /** The host asked to wrap up once this round ends. */
  endAfterRound: z.boolean(),
  /** How many votes each voter hands out this matchup (3 in the final, else 1). */
  votesPerVoter: z.number().int(),
  multiplier: z.number(),
  /** Epoch ms when the current phase ends, or null if it waits on the host. */
  deadline: z.number().nullable(),
  serverNow: z.number(),
  /** Writing phase: answers submitted per player id, out of `answersNeeded`. */
  submitted: z.record(z.number().int()),
  answersNeeded: z.number().int(),
  matchup: MatchupView.nullable(),
  scores: z.record(z.number().int()),
  /** Points gained this round, for the scores screen. */
  roundGains: z.record(z.number().int()),
  /** The MC has the floor: the phase timer waits until they finish. */
  held: z.boolean(),
  /** The MC put someone on the spot. */
  hotSeat: z.lazy(() => HotSeatView).nullable(),
});
export type GameView = z.infer<typeof GameView>;

/** Private, per-device view. */
export const YouView = z.object({
  playerId: z.string(),
  role: z.lazy(() => Role),
  prompts: z.array(z.object({ id: z.string(), text: z.string(), answered: z.boolean() })),
  canVote: z.boolean(),
  votedFor: z.string().nullable(),
  /** Every answer id this device voted for (repeats allowed in the final). */
  votes: z.array(z.string()),
  /** This device's own answer in a bonus/final vote: it cannot vote for it. */
  ownAnswerId: z.string().nullable(),
  inMatchup: z.boolean(),
  /** Write-your-own: prompts this player still has to write before the game starts. */
  promptsToWrite: z.number().int(),
  /** Set when the MC is asking this device a question it has not answered yet. */
  hotSeat: z.object({ kind: z.lazy(() => HotSeatKind), question: z.string(), deadline: z.number() }).nullable(),
});
export type YouView = z.infer<typeof YouView>;

export const HotSeatKind = z.enum(['word', 'opinion', 'plea']);
export type HotSeatKind = z.infer<typeof HotSeatKind>;
export const HOT_SEAT_MAX = 60;

export const HotSeatView = z.object({
  playerId: z.string(),
  kind: HotSeatKind,
  question: z.string(),
  deadline: z.number(),
  /** Filled once they answer (or time runs out: null answer, answered true). */
  answered: z.boolean(),
  answer: z.string().nullable(),
});
export type HotSeatView = z.infer<typeof HotSeatView>;

// ---------- the show (MC audio) ----------

/** The random events the MC can spring on a matchup. */
export const ShowEvent = z.enum(['improv', 'news', 'advert', 'caller', 'fanMail', 'court']);
export type ShowEvent = z.infer<typeof ShowEvent>;

export const CueItem = z.discriminatedUnion('type', [
  /** A spoken line. `speaker` is the MC's name or an improv character's. */
  z.object({ type: z.literal('voice'), url: z.string(), speaker: z.string(), text: z.string(), mc: z.boolean() }),
  /** A multi-voice improv scene rendered as one file, with its script for captions. */
  z.object({
    type: z.literal('scene'),
    url: z.string(),
    title: z.string(),
    cast: z.array(z.object({ name: z.string(), blurb: z.string() })),
    lines: z.array(z.object({ speaker: z.string(), text: z.string() })),
    /** Which event this is, for its on-screen look. */
    event: ShowEvent.optional(),
  }),
  /** A sound effect generated for this moment. */
  z.object({ type: z.literal('sfx'), url: z.string(), label: z.string() }),
  /** One of the baked sounds that ship with the host app (file name without .mp3). */
  z.object({ type: z.literal('baked'), name: z.string() }),
]);
export type CueItem = z.infer<typeof CueItem>;

export const Cue = z.object({
  id: z.string(),
  kind: z.enum(['open', 'roundIntro', 'read', 'reaction', 'improv', 'event', 'hotSeat', 'hotSeatReact', 'scores', 'finale']),
  /** Items play in order; the host reports back with host:cueDone when the last one ends. */
  items: z.array(CueItem),
});
export type Cue = z.infer<typeof Cue>;

export const Role = z.enum(['player', 'audience']);
export type Role = z.infer<typeof Role>;

// ---------- client -> server payloads ----------

export const HostCreateRoom = z.object({
  hostToken: z.string().min(1),
  settings: RoomSettings.partial().default({}),
});
export const HostResume = z.object({ hostToken: z.string().min(1), code: RoomCode });
export const HostKick = z.object({ playerId: z.string() });
export const HostAddBots = z.object({ count: z.number().int().min(1).max(10) });
export const PlayerAnswer = z.object({ promptId: z.string().max(64), text: z.string().max(500) });
export const PlayerVote = z.object({ answerId: z.string().max(64) });
/** Final round: the whole set of votes at once (answer ids, repeats allowed). */
export const PlayerVotes = z.object({ answerIds: z.array(z.string().max(64)).min(1).max(FINAL_VOTES) });
export const HostControl = z.object({
  action: z.enum(['endAfterRound', 'cancelEndAfterRound', 'skipToFinal', 'endNow', 'anotherRound', 'toFinale']),
});
export type HostControlAction = z.infer<typeof HostControl>['action'];
export const PlayerHotSeat = z.object({ text: z.string().max(500) });
/** A prompt a player wrote (lobby, or the write-your-own phase). */
export const HostHideAnswer = z.object({ answerId: z.string().max(40) });
export const PlayerPrompt = z.object({ text: z.string().max(500) });
export const HostCueDone = z.object({ id: z.string().max(64) });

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
  'host:skip': () => void;
  'host:control': (p: z.input<typeof HostControl>) => void;
  /** Blank out an answer on screen (it then scores like a safety answer). */
  'host:hideAnswer': (p: z.input<typeof HostHideAnswer>) => void;
  'host:addBots': (p: z.input<typeof HostAddBots>) => void;
  'host:cueDone': (p: z.input<typeof HostCueDone>) => void;
  'player:prompt': (p: z.input<typeof PlayerPrompt>, ack: (r: Ack<{ mine: number }>) => void) => void;
  'player:hotSeat': (p: z.input<typeof PlayerHotSeat>, ack: (r: Ack<null>) => void) => void;
  'player:answer': (p: z.input<typeof PlayerAnswer>, ack: (r: Ack<null>) => void) => void;
  'player:vote': (p: z.input<typeof PlayerVote>) => void;
  'player:votes': (p: z.input<typeof PlayerVotes>, ack: (r: Ack<null>) => void) => void;
  'player:join': (p: z.input<typeof PlayerJoin>, ack: (r: JoinAck) => void) => void;
  'player:startGame': () => void;
}

export interface ServerToClientEvents {
  'room:state': (s: RoomState) => void;
  'you:state': (s: YouView) => void;
  'you:kicked': () => void;
  'room:closed': (reason: string) => void;
  /** Host only: something for the MC to say or play. */
  'show:cue': (c: Cue) => void;
  /** Host only: the moment moved on; drop anything still queued or playing. */
  'show:flush': () => void;
}
