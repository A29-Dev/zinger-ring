import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomSettings } from '@zinger/shared';
import { Room } from './room';
import { MemoryStore } from './store';
import { TIMINGS } from './game/game';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const settings = RoomSettings.parse({ mainRounds: 2, answerSeconds: 30, voteSeconds: 10, bonusRound: false, finalRound: false });
const avatar = { preset: 'blob', color: '#ff8800' };

async function settle(room: Room) {
  await vi.advanceTimersByTimeAsync(0);
  await room.flushWrites();
}

describe('saving and resuming', () => {
  it('saves every phase, survives a "crash" mid-round, and finishes with full history', async () => {
    const store = new MemoryStore();
    const room = new Room('BCDF', settings, 'https://x/join/BCDF', () => {}, store);
    const human = room.join({ name: 'Sam', avatar, deviceToken: 'device-sam-1', socketId: 's1' });
    expect(human.ok).toBe(true);
    room.addBots(3);
    room.startGame();
    await settle(room);

    const gameId = room.gameId!;
    expect(store.games.get(gameId)?.status).toBe('active');
    expect(store.games.get(gameId)?.players.size).toBe(4);
    expect(store.games.get(gameId)?.matchups.size).toBe(4);

    // Into writing; the human answers one prompt, then the server dies.
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    const sam = room.seats().find((s) => s.name === 'Sam')!;
    const [p1] = room.game!.youView(sam).prompts;
    room.game!.submitAnswer(sam.id, p1.id, 'my saved answer');
    await room.saveNow();
    expect(store.games.get(gameId)?.phase).toBe('writing');

    // A fresh process loads the snapshot.
    const [saved] = await store.loadResumable(60_000);
    expect(saved.id).toBe(gameId);
    const back = Room.restore(saved.id, saved.snapshot, () => {}, store);
    expect(back.game!.phase).toBe('writing');
    expect(back.players.size).toBe(4);

    // Sam's phone comes back with the same device token and gets the same seat + saved answer.
    const rejoin = back.join({ name: 'Sam', avatar, deviceToken: 'device-sam-1', socketId: 's2' });
    expect(rejoin.ok && rejoin.player.id).toBe(sam.id);
    const prompts = back.game!.youView(back.seats().find((s) => s.id === sam.id)!).prompts;
    expect(prompts.find((p) => p.id === p1.id)?.answered).toBe(true);
    // Resumed timers give people at least 25s to get back.
    expect(back.game!.view().deadline! - Date.now()).toBeGreaterThanOrEqual(25_000);

    // Bots pick up where they left off: they finish writing without waiting for the timer.
    const botSeats = back.seats().filter((s) => s.isBot);
    await vi.advanceTimersByTimeAsync(20_000);
    for (const b of botSeats) expect(back.game!.view().submitted[b.id]).toBe(2);

    // Play the rest out (bots + timeouts).
    for (let i = 0; i < 600 && back.game!.phase !== 'gameOver'; i++) await vi.advanceTimersByTimeAsync(1000);
    expect(back.game!.phase).toBe('gameOver');
    await back.flushWrites();

    const g = store.games.get(gameId)!;
    expect(g.status).toBe('finished');
    expect(g.winnerName).toBeTruthy();
    expect(g.answers.find((a) => a.text === 'my saved answer')).toBeTruthy();

    const detail = await store.getGame(gameId);
    expect(detail!.matchups).toHaveLength(8);
    expect(detail!.players.map((p) => p.rank)).toEqual([1, 2, 3, 4]);
    const total = detail!.players.reduce((n, p) => n + (p.score ?? 0), 0);
    const fromMatchups = detail!.matchups.flatMap((m) => m.answers).reduce((n, a) => n + a.points, 0);
    expect(fromMatchups).toBe(total);

    expect(await store.loadResumable(60_000)).toHaveLength(0);
    back.close();
  });

  it('marks an abandoned game', async () => {
    const store = new MemoryStore();
    const room = new Room('BCDG', settings, 'x', () => {}, store);
    room.addBots(3);
    room.startGame();
    room.close('abandoned');
    await settle(room);
    expect(store.games.get(room.gameId!)?.status).toBe('abandoned');
  });
});
