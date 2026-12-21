import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomSettings } from '@zinger/shared';
import { Room } from './room';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Room with bots', () => {
  it('plays a whole game with 1 human-free table of bots', () => {
    const room = new Room('BCDF', RoomSettings.parse({ mainRounds: 2, answerSeconds: 30, voteSeconds: 10 }), 'x');
    expect(room.addBots(6)).toBe(6);
    expect(room.startGame()).toBe(true);
    // Bots answer within the timer and vote; give it plenty of simulated time.
    for (let i = 0; i < 400 && room.game!.phase !== 'gameOver'; i++) vi.advanceTimersByTime(1000);
    expect(room.game!.phase).toBe('gameOver');
    const scores = Object.values(room.game!.view().scores);
    expect(scores).toHaveLength(6);
    expect(scores.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    room.close();
  });
});
