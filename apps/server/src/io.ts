import type { Server as HttpServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { Server, type Socket } from 'socket.io';
import {
  HostCreateRoom,
  HostKick,
  HostResume,
  MIN_PLAYERS,
  PlayerJoin,
  RoomSettings,
  cleanName,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@zinger/shared';
import { makeRoomCode } from './codes';
import { Room } from './room';

interface SocketData {
  code?: string;
  kind?: 'host' | 'player';
}

type IO = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type Sock = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

export interface IoOptions {
  hostToken: string;
  publicUrl: string;
  /** Rooms with no host and no activity for this long are removed. */
  idleMs?: number;
}

function tokenOk(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function attachIo(http: HttpServer, opts: IoOptions) {
  const io: IO = new Server(http, {
    cors: { origin: true },
    // Phones lock their screens; be generous before declaring a socket dead.
    pingInterval: 10_000,
    pingTimeout: 20_000,
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60_000 },
  });
  const rooms = new Map<string, Room>();

  const broadcast = (room: Room) => io.to(room.code).emit('room:state', room.toState());

  const sweep = setInterval(() => {
    const idle = opts.idleMs ?? 60 * 60_000;
    for (const [code, room] of rooms) {
      if (!room.hostSocketId && Date.now() - room.lastActivity > idle) {
        io.to(code).emit('room:closed', 'The room timed out');
        rooms.delete(code);
      }
    }
  }, 60_000);
  sweep.unref();

  const startGame = (room: Room) => {
    if (room.phase !== 'lobby') return;
    if (room.seated().length < MIN_PLAYERS) return;
    room.phase = 'playing'; // the real state machine arrives in Phase 2
    room.touch();
    broadcast(room);
  };

  io.on('connection', (socket: Sock) => {
    const roomOf = () => (socket.data.code ? rooms.get(socket.data.code) : undefined);

    socket.on('host:createRoom', (raw, ack) => {
      const p = HostCreateRoom.safeParse(raw);
      if (!p.success) return ack({ ok: false, error: 'Bad request' });
      if (!tokenOk(p.data.hostToken, opts.hostToken)) return ack({ ok: false, error: 'Wrong host token' });
      const code = makeRoomCode((c) => rooms.has(c));
      const settings = RoomSettings.parse(p.data.settings);
      const room = new Room(code, settings, `${opts.publicUrl}/join/${code}`);
      room.hostSocketId = socket.id;
      rooms.set(code, room);
      socket.data = { code, kind: 'host' };
      socket.join(code);
      ack({ ok: true, data: { code, joinUrl: room.joinUrl } });
      broadcast(room);
    });

    socket.on('host:resume', (raw, ack) => {
      const p = HostResume.safeParse(raw);
      if (!p.success) return ack({ ok: false, error: 'Bad request' });
      if (!tokenOk(p.data.hostToken, opts.hostToken)) return ack({ ok: false, error: 'Wrong host token' });
      const room = rooms.get(p.data.code);
      if (!room) return ack({ ok: false, error: 'Room not found' });
      room.hostSocketId = socket.id;
      room.touch();
      socket.data = { code: room.code, kind: 'host' };
      socket.join(room.code);
      ack({ ok: true, data: { code: room.code, joinUrl: room.joinUrl } });
      broadcast(room);
    });

    socket.on('host:kick', (raw) => {
      const room = roomOf();
      const p = HostKick.safeParse(raw);
      if (!room || socket.data.kind !== 'host' || !p.success) return;
      const kicked = room.kick(p.data.playerId);
      if (kicked?.socketId) {
        const s = io.sockets.sockets.get(kicked.socketId);
        s?.emit('you:kicked');
        s?.leave(room.code);
        if (s) s.data = {};
      }
      broadcast(room);
    });

    socket.on('host:startGame', () => {
      const room = roomOf();
      if (room && socket.data.kind === 'host') startGame(room);
    });

    socket.on('player:join', (raw, ack) => {
      const p = PlayerJoin.safeParse(raw);
      if (!p.success) return ack({ ok: false, error: 'Check the room code' });
      const room = rooms.get(p.data.code);
      if (!room) return ack({ ok: false, error: "That room doesn't exist" });
      const name = cleanName(p.data.name);
      if (!name.ok) return ack({ ok: false, error: name.reason });
      const res = room.join({ name: name.name, avatar: p.data.avatar, deviceToken: p.data.deviceToken, socketId: socket.id });
      if (!res.ok) return ack({ ok: false, error: res.error });
      socket.data = { code: room.code, kind: 'player' };
      socket.join(room.code);
      ack({ ok: true, data: { playerId: res.player.id, role: res.player.role, code: room.code } });
      broadcast(room);
    });

    socket.on('player:startGame', () => {
      const room = roomOf();
      if (!room || socket.data.kind !== 'player') return;
      const me = room.findBySocket(socket.id);
      if (me && room.vip()?.id === me.id) startGame(room);
    });

    socket.on('disconnect', () => {
      const room = roomOf();
      if (!room) return;
      room.disconnect(socket.id);
      broadcast(room);
    });
  });

  return { io, rooms };
}
