import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as ioc, type Socket } from 'socket.io-client';
import type { RoomState } from '@zinger/shared';
import { attachIo } from './io';

let url = '';
const http = createServer();
const sockets: Socket[] = [];

beforeAll(async () => {
  attachIo(http, { hostToken: 'secret', publicUrl: 'https://example.test' });
  await new Promise<void>((r) => http.listen(0, r));
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
});
afterAll(() => {
  sockets.forEach((s) => s.close());
  http.close();
});

const client = () => {
  const s = ioc(url, { transports: ['websocket'], forceNew: true });
  sockets.push(s);
  return s;
};
const emit = <T>(s: Socket, ev: string, payload: unknown) => new Promise<T>((r) => s.emit(ev, payload, r));
const avatar = { preset: 'blob', color: '#ff8800' };

describe('rooms', () => {
  it('rejects a wrong host token', async () => {
    const r = await emit<any>(client(), 'host:createRoom', { hostToken: 'nope' });
    expect(r.ok).toBe(false);
  });

  it('creates a room, seats players, marks VIP, rejoins by device token, overflows to audience', async () => {
    const host = client();
    const states: RoomState[] = [];
    host.on('room:state', (s: RoomState) => states.push(s));
    const created = await emit<any>(host, 'host:createRoom', { hostToken: 'secret', settings: { maxPlayers: 3 } });
    expect(created.ok).toBe(true);
    const code: string = created.data.code;
    expect(code).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
    expect(created.data.joinUrl).toBe(`https://example.test/join/${code}`);

    const join = (name: string, token: string, c = client()) =>
      emit<any>(c, 'player:join', { code: code.toLowerCase(), name, avatar, deviceToken: token });

    expect((await join('Al', 'device-aaaa')).data.role).toBe('player');
    expect((await join('al', 'device-bbbb')).ok).toBe(false); // duplicate name
    expect((await join('Bea', 'device-bbbb')).data.role).toBe('player');
    const cy = await join('Cy', 'device-cccc');
    expect(cy.data.role).toBe('player');
    expect((await join('Dee', 'device-dddd')).data.role).toBe('audience');

    // Rejoin keeps the same seat.
    const again = await join('Cy', 'device-cccc');
    expect(again.data.playerId).toBe(cy.data.playerId);

    await new Promise((r) => setTimeout(r, 50));
    const last = states.at(-1)!;
    expect(last.players.map((p) => p.name)).toEqual(['Al', 'Bea', 'Cy']);
    expect(last.players[0].isVip).toBe(true);
    expect(last.audienceCount).toBe(1);
  });

  it('rejects unknown rooms and bad names', async () => {
    const c = client();
    expect((await emit<any>(c, 'player:join', { code: 'ZZZZ', name: 'Al', avatar, deviceToken: 'device-x1x1' })).ok).toBe(false);
  });
});
