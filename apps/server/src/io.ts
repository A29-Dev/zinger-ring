import type { Server as HttpServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { Server, type Socket } from 'socket.io';
import {
  HostAddBots,
  HostCreateRoom,
  HostKick,
  HostCueDone,
  HostResume,
  PlayerAnswer,
  PlayerHotSeat,
  PlayerPrompt,
  HostHideAnswer,
  PlayerJoin,
  PlayerVote,
  PlayerVotes,
  HostControl,
  RoomSettings,
  cleanName,
  failsWordList,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@zinger/shared';
import { makeRoomCode } from './codes';
import { Room, type ShowServices } from './room';
import type { Store } from './store';
import type { Assistant } from './ai/assistant';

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
  store?: Store | null;
  /** Games saved within this window are picked back up at startup. */
  resumeWindowMs?: number;
  /** The live MC; null runs silent games. */
  show?: ShowServices | null;
  /** Claude backstage (fresh prompts, safety answers, moderation); null uses the word lists and bank only. */
  ai?: Assistant | null;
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

  /** Send the shared room state to everyone, and each device its private view. */
  const broadcast = (room: Room) => {
    io.to(room.code).emit('room:state', room.toState());
    if (!room.game) return;
    for (const seat of room.seats()) {
      const p = room.players.get(seat.id);
      if (p?.socketId) io.to(p.socketId).emit('you:state', room.game.youView(seat));
    }
  };

  /** Hook a room up to the socket layer (cues go to its host only). */
  const wire = (room: Room) => {
    room.show = opts.show ?? null;
    room.ai = opts.ai ?? null;
    // Start on fresh prompts while people join, so even round one can use some.
    if (room.phase === 'lobby') void room.prepare();
    room.onCue = (cue) => {
      if (room.hostSocketId) io.to(room.hostSocketId).emit('show:cue', cue);
    };
    room.onFlush = () => {
      if (room.hostSocketId) io.to(room.hostSocketId).emit('show:flush');
    };
    return room;
  };

  const sweep = setInterval(() => {
    const idle = opts.idleMs ?? 60 * 60_000;
    for (const [code, room] of rooms) {
      if (!room.hostSocketId && Date.now() - room.lastActivity > idle) {
        io.to(code).emit('room:closed', 'The room timed out');
        room.close('abandoned');
        rooms.delete(code);
      }
    }
  }, 60_000);
  sweep.unref();

  const startGame = (room: Room) => {
    if (!room.startGame()) broadcast(room);
  };

  io.on('connection', (socket: Sock) => {
    const roomOf = () => (socket.data.code ? rooms.get(socket.data.code) : undefined);

    socket.on('host:createRoom', (raw, ack) => {
      const p = HostCreateRoom.safeParse(raw);
      if (!p.success) return ack({ ok: false, error: 'Bad request' });
      if (!tokenOk(p.data.hostToken, opts.hostToken)) return ack({ ok: false, error: 'Wrong host token' });
      const code = makeRoomCode((c) => rooms.has(c));
      const settings = RoomSettings.parse(p.data.settings);
      if (settings.theme) {
        if (failsWordList(settings.theme, settings.rating)) return ack({ ok: false, error: 'Try a different theme' });
        settings.promptPack = 'base'; // a theme writes its own prompts
      }
      const room = wire(new Room(code, settings, `${opts.publicUrl}/join/${code}`, broadcast, opts.store ?? null));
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

    socket.on('host:skip', () => {
      const room = roomOf();
      if (room?.game && socket.data.kind === 'host') room.game.skip();
    });

    socket.on('host:control', (raw) => {
      const room = roomOf();
      const p = HostControl.safeParse(raw);
      const g = room?.game;
      if (!g || socket.data.kind !== 'host' || !p.success) return;
      switch (p.data.action) {
        case 'endAfterRound':
          return g.setEndAfterRound(true);
        case 'cancelEndAfterRound':
          return g.setEndAfterRound(false);
        case 'skipToFinal':
          return g.skipToFinal();
        case 'endNow':
          return g.endNow();
        case 'anotherRound':
        case 'toFinale':
          return g.decide(p.data.action);
      }
    });

    socket.on('host:hideAnswer', (raw) => {
      const room = roomOf();
      const p = HostHideAnswer.safeParse(raw);
      if (room?.game && socket.data.kind === 'host' && p.success) room.game.hideAnswer(p.data.answerId);
    });

    socket.on('host:addBots', (raw) => {
      const room = roomOf();
      const p = HostAddBots.safeParse(raw);
      if (!room || socket.data.kind !== 'host' || !p.success) return;
      if (room.addBots(p.data.count) > 0) broadcast(room);
    });

    socket.on('player:answer', (raw, ack) => {
      const room = roomOf();
      const p = PlayerAnswer.safeParse(raw);
      const me = room?.findBySocket(socket.id);
      if (!room?.game || !me || !p.success) return ack({ ok: false, error: 'Not now' });
      const r = room.submitAnswer(me.id, p.data.promptId, p.data.text);
      ack(r.ok ? { ok: true, data: null } : r);
    });

    socket.on('host:cueDone', (raw) => {
      const room = roomOf();
      const p = HostCueDone.safeParse(raw);
      if (room && socket.data.kind === 'host' && p.success) room.director?.cueDone(p.data.id);
    });

    socket.on('player:hotSeat', (raw, ack) => {
      const room = roomOf();
      const p = PlayerHotSeat.safeParse(raw);
      const me = room?.findBySocket(socket.id);
      if (!room?.game || !me || !p.success) return ack({ ok: false, error: 'Not now' });
      const r = room.game.answerHotSeat(me.id, p.data.text);
      ack(r.ok ? { ok: true, data: null } : r);
    });

    socket.on('player:prompt', async (raw, ack) => {
      const room = roomOf();
      const p = PlayerPrompt.safeParse(raw);
      const me = room?.findBySocket(socket.id);
      if (!room || !me || !p.success) return ack({ ok: false, error: 'Not now' });
      if (opts.ai?.enabled && !failsWordList(p.data.text, room.settings.rating)) {
        const v = await opts.ai.moderate([{ kind: 'prompt', text: p.data.text }], room.settings.rating, 3500);
        if (v && !v[0].allowed) return ack({ ok: false, error: 'Try a different prompt' });
      }
      const r = room.addPrompt(me.id, p.data.text);
      ack(r.ok ? { ok: true, data: { mine: r.mine } } : r);
    });

    socket.on('player:vote', (raw) => {
      const room = roomOf();
      const p = PlayerVote.safeParse(raw);
      const me = room?.findBySocket(socket.id);
      if (room?.game && me && p.success) room.game.vote(me.id, p.data.answerId);
    });

    socket.on('player:votes', (raw, ack) => {
      const room = roomOf();
      const p = PlayerVotes.safeParse(raw);
      const me = room?.findBySocket(socket.id);
      if (!room?.game || !me || !p.success) return ack({ ok: false, error: 'Not now' });
      const r = room.game.voteMany(me.id, p.data.answerIds);
      ack(r.ok ? { ok: true, data: null } : r);
    });

    socket.on('player:join', async (raw, ack) => {
      const p = PlayerJoin.safeParse(raw);
      if (!p.success) return ack({ ok: false, error: 'Check the room code' });
      const room = rooms.get(p.data.code);
      if (!room) return ack({ ok: false, error: "That room doesn't exist" });
      const name = cleanName(p.data.name);
      if (!name.ok) return ack({ ok: false, error: name.reason });
      if (failsWordList(name.name, room.settings.rating)) return ack({ ok: false, error: 'Pick a different name' });
      // Claude checks new names (not someone rejoining their seat); if it is slow or down, the name goes through.
      if (opts.ai?.enabled && !room.findByDevice(p.data.deviceToken)) {
        const v = await opts.ai.moderate([{ kind: 'name', text: name.name }], room.settings.rating, 3000);
        if (v && !v[0].allowed) return ack({ ok: false, error: 'Pick a different name' });
      }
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

  /** Pick up games that were running when the server last stopped. */
  const resume = async () => {
    const store = opts.store;
    if (!store) return 0;
    const saved = await store.loadResumable(opts.resumeWindowMs ?? 3 * 60 * 60_000);
    let n = 0;
    for (const { id, snapshot } of saved) {
      if (rooms.has(snapshot.code)) continue;
      try {
        if (snapshot.game.phase === 'gameOver') {
          await store.setStatus(id, 'finished');
          continue;
        }
        rooms.set(snapshot.code, wire(Room.restore(id, snapshot, broadcast, store, opts.show ?? null)));
        n++;
      } catch (e) {
        console.error(`Could not resume game ${id}:`, e);
        await store.setStatus(id, 'abandoned').catch(() => {});
      }
    }
    return n;
  };

  return { io, rooms, resume };
}
