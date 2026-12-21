import { randomUUID } from 'node:crypto';
import type { Avatar, Role, RoomSettings, RoomState } from '@zinger/shared';

export interface Player {
  id: string;
  deviceToken: string;
  name: string;
  avatar: Avatar;
  role: Role;
  socketId: string | null;
  joinedAt: number;
}

export type JoinResult =
  | { ok: true; player: Player; rejoined: boolean }
  | { ok: false; error: string };

export class Room {
  readonly players = new Map<string, Player>(); // by player id
  phase: RoomState['phase'] = 'lobby';
  hostSocketId: string | null = null;
  lastActivity = Date.now();

  constructor(
    readonly code: string,
    public settings: RoomSettings,
    readonly joinUrl: string,
  ) {}

  touch() {
    this.lastActivity = Date.now();
  }

  /** Seated players in join order (audience excluded). */
  seated(): Player[] {
    return [...this.players.values()].filter((p) => p.role === 'player').sort((a, b) => a.joinedAt - b.joinedAt);
  }

  vip(): Player | undefined {
    return this.seated()[0];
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
        connected: p.socketId !== null,
      })),
      audienceCount: [...this.players.values()].filter((p) => p.role === 'audience').length,
      hostConnected: this.hostSocketId !== null,
      joinUrl: this.joinUrl,
    };
  }
}
