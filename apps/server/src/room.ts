import { randomUUID } from 'node:crypto';
import type { Avatar, Role, RoomSettings, RoomState } from '@zinger/shared';
import { BOT_ANSWERS, BOT_NAMES, SAFETY_ANSWERS } from './content/answers';
import { PromptDeck } from './content/prompts';
import { BotDriver } from './game/bots';
import { Game, type Seat } from './game/game';

const pick = <T>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];
const BOT_COLORS = ['#ff5d73', '#ffb347', '#5be37d', '#4cc9f0', '#7b6cff', '#f15bb5'];
const BOT_SHAPES = ['blob', 'spike', 'square', 'star'];

export interface Player {
  id: string;
  deviceToken: string;
  name: string;
  avatar: Avatar;
  role: Role;
  socketId: string | null;
  joinedAt: number;
  isBot: boolean;
}

export type JoinResult =
  | { ok: true; player: Player; rejoined: boolean }
  | { ok: false; error: string };

export class Room {
  readonly players = new Map<string, Player>(); // by player id
  phase: RoomState['phase'] = 'lobby';
  hostSocketId: string | null = null;
  lastActivity = Date.now();
  game: Game | null = null;
  private bots = new BotDriver(() => pick(BOT_ANSWERS));

  constructor(
    readonly code: string,
    public settings: RoomSettings,
    readonly joinUrl: string,
    /** Called whenever anything players can see has changed. */
    private onChange: (room: Room) => void = () => {},
  ) {}

  seats(): Seat[] {
    return [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      isBot: p.isBot,
      role: p.role,
      online: p.isBot || p.socketId !== null,
    }));
  }

  addBots(count: number): number {
    let added = 0;
    for (let i = 0; i < count; i++) {
      if (this.phase !== 'lobby' || this.seated().length >= this.settings.maxPlayers) break;
      const taken = new Set([...this.players.values()].map((p) => p.name));
      const name = BOT_NAMES.find((n) => !taken.has(n)) ?? `Bot${this.players.size + 1}`;
      const id = randomUUID();
      this.players.set(id, {
        id,
        deviceToken: `bot:${id}`,
        name,
        avatar: { preset: pick(BOT_SHAPES), color: pick(BOT_COLORS) },
        role: 'player',
        socketId: null,
        joinedAt: Date.now() + i,
        isBot: true,
      });
      added++;
    }
    return added;
  }

  startGame(): boolean {
    if (this.phase !== 'lobby' || this.seated().length < 3) return false;
    this.phase = 'playing';
    this.touch();
    this.game = new Game(this.settings, {
      seats: () => this.seats(),
      onChange: () => this.changed(),
      prompts: new PromptDeck(this.settings.rating),
      safetyAnswer: () => pick(SAFETY_ANSWERS),
    });
    this.game.start();
    return true;
  }

  /** Let bots react, then tell the room. */
  changed() {
    if (this.game) {
      this.bots.update(
        this.game,
        this.seats().filter((s) => s.isBot),
        this.settings.answerSeconds,
      );
    }
    this.onChange(this);
  }

  close() {
    this.game?.stop();
    this.bots.stop();
  }

  touch() {
    this.lastActivity = Date.now();
  }

  /** Seated players in join order (audience excluded). */
  seated(): Player[] {
    return [...this.players.values()].filter((p) => p.role === 'player').sort((a, b) => a.joinedAt - b.joinedAt);
  }

  vip(): Player | undefined {
    return this.seated().find((p) => !p.isBot);
  }

  findByDevice(token: string): Player | undefined {
    for (const p of this.players.values()) if (p.deviceToken === token) return p;
    return undefined;
  }

  findBySocket(socketId: string): Player | undefined {
    for (const p of this.players.values()) if (p.socketId === socketId) return p;
    return undefined;
  }

  join(input: { name: string; avatar: Avatar; deviceToken: string; socketId: string }): JoinResult {
    this.touch();
    const existing = this.findByDevice(input.deviceToken);
    if (existing) {
      existing.socketId = input.socketId;
      // Allow renaming/re-avatar only while in the lobby.
      if (this.phase === 'lobby') {
        existing.name = input.name;
        existing.avatar = input.avatar;
      }
      return { ok: true, player: existing, rejoined: true };
    }

    const nameTaken = [...this.players.values()].some((p) => p.name.toLowerCase() === input.name.toLowerCase());
    if (nameTaken) return { ok: false, error: 'Someone already has that name' };

    const full = this.seated().length >= this.settings.maxPlayers;
    const role: Role = this.phase === 'lobby' && !full ? 'player' : 'audience';
    if (role === 'audience' && !this.settings.audience) {
      return { ok: false, error: this.phase === 'lobby' ? 'The room is full' : 'The game has already started' };
    }

    const player: Player = {
      id: randomUUID(),
      deviceToken: input.deviceToken,
      name: input.name,
      avatar: input.avatar,
      role,
      socketId: input.socketId,
      joinedAt: Date.now(),
      isBot: false,
    };
    this.players.set(player.id, player);
    return { ok: true, player, rejoined: false };
  }

  kick(playerId: string): Player | undefined {
    const p = this.players.get(playerId);
    if (p) this.players.delete(playerId);
    return p;
  }

  disconnect(socketId: string) {
    const p = this.findBySocket(socketId);
    if (p) p.socketId = null;
    if (this.hostSocketId === socketId) this.hostSocketId = null;
  }

  toState(): RoomState {
    const vip = this.vip();
    return {
      code: this.code,
      phase: this.phase,
      settings: this.settings,
      players: this.seated().map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        isVip: p.id === vip?.id,
        isBot: p.isBot,
        connected: p.isBot || p.socketId !== null,
      })),
      audienceCount: [...this.players.values()].filter((p) => p.role === 'audience').length,
      hostConnected: this.hostSocketId !== null,
      joinUrl: this.joinUrl,
      game: this.game?.view() ?? null,
    };
  }
}
