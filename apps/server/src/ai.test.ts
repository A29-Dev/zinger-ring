import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failsWordList, RoomSettings } from '@zinger/shared';
import { Room } from './room';
import { HIDDEN_ANSWER, TIMINGS } from './game/game';
import type { Assistant } from './ai/assistant';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const avatar = { preset: 'blob', color: '#ff8800' };

/** A stand-in for Claude: answers instantly; its moderator flags any text containing "BANNED" (used for names and prompts). */
function fakeAi(over: Partial<Assistant> = {}): Assistant {
  return {
    enabled: true,
    freshPrompts: async ({ count }: { count: number }) => ({
      theme: 'test',
      prompts: Array.from({ length: count }, (_, i) => `Fresh prompt number ${i + 1} about spoons`),
    }),
    safetyAnswers: async (prompts: string[]) => prompts.map((_, i) => [`claude safety ${i}a`, `claude safety ${i}b`]),
    moderate: async (items: { text: string }[]) => items.map((it) => ({ allowed: !it.text.includes('BANNED'), reason: 'test' })),
    ...over,
  } as unknown as Assistant;
}

function table(rating: 'adult' | 'family' = 'adult', ai: Assistant | null = fakeAi()) {
  const room = new Room('BCDF', RoomSettings.parse({ mainRounds: 2, answerSeconds: 30, voteSeconds: 10, rating, bonusRound: false, finalRound: false }), 'x');
  room.ai = ai;
  const sam = room.join({ name: 'Sam', avatar, deviceToken: 'dev-sam', socketId: 's1' });
  if (!sam.ok) throw new Error('join');
  room.addBots(3);
  return { room, sam: sam.player };
}

const promptsNow = (room: Room) => Array.from({ length: room.game!.matchupCount }, (_, i) => room.game!.matchupDetail(i)!.prompt);

describe('word lists', () => {
  it('blocks slurs everywhere and swearing only in family games', () => {
    expect(failsWordList('what the fuck', 'adult')).toBe(false);
    expect(failsWordList('what the fuck', 'family')).toBe(true);
    expect(failsWordList('Scunthorpe shitake mushrooms', 'family')).toBe(false);
    expect(failsWordList('n1gger', 'adult')).toBe(true);
  });
});

describe('Claude backstage', () => {
  it('deals fresh prompts made in the lobby in round one', async () => {
    const { room } = table();
    room.forgePrompts(12);
    await vi.advanceTimersByTimeAsync(0);
    room.startGame();
    expect(promptsNow(room).every((p) => p.startsWith('Fresh prompt'))).toBe(true);
    room.close();
  });

  it('falls back to the bank when Claude has nothing', async () => {
    const { room } = table('adult', fakeAi({ freshPrompts: async () => null } as Partial<Assistant>));
    room.forgePrompts(12);
    await vi.advanceTimersByTimeAsync(0);
    room.startGame();
    expect(promptsNow(room).some((p) => p.startsWith('Fresh prompt'))).toBe(false);
    expect(promptsNow(room)).toHaveLength(4);
    room.close();
  });

  it('never censors answers: they go in exactly as typed, even in family games', async () => {
    const { room, sam } = table('family');
    room.startGame();
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    await vi.advanceTimersByTimeAsync(0);
    const seat = room.seats().find((s) => s.id === sam.id)!;
    const [p1, p2] = room.game!.youView(seat).prompts;
    expect(room.submitAnswer(sam.id, p1.id, 'holy shit, something BANNED').ok).toBe(true);
    expect(room.submitAnswer(sam.id, p2.id, 'n1gger').ok).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    const mine = (id: string) => room.game!.matchupDetail(room.game!.matchupIndexOf(id))!.answers.find((a) => a.playerId === sam.id)!;
    expect(mine(p1.id)).toMatchObject({ text: 'holy shit, something BANNED', isSafety: false });
    expect(mine(p2.id).isSafety).toBe(false);
    room.close();
  });

  it('uses Claude safety answers only for someone who ran out of time', async () => {
    const { room, sam } = table();
    room.startGame();
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 100 && room.game!.phase === 'writing'; i++) vi.advanceTimersByTime(1000);
    const seat = room.seats().find((s) => s.id === sam.id)!;
    const sams = Array.from({ length: room.game!.matchupCount }, (_, i) => room.game!.matchupDetail(i)!)
      .flatMap((m) => m.answers)
      .filter((a) => a.playerId === seat.id);
    expect(sams).toHaveLength(2);
    for (const a of sams) expect(a).toMatchObject({ isSafety: true, text: expect.stringMatching(/^claude safety/) });
    room.close();
  });

  it('lets the host hide an answer on screen', () => {
    const { room } = table('adult', null);
    room.startGame();
    for (let i = 0; i < 200 && room.game!.phase !== 'voting'; i++) vi.advanceTimersByTime(500);
    const view = room.game!.view().matchup!;
    expect(room.game!.hideAnswer(view.answers[0].id)).toBe(true);
    expect(room.game!.view().matchup!.answers[0].text).toBe(HIDDEN_ANSWER);
    expect(room.game!.hideAnswer('nope')).toBe(false);
    room.close();
  });
});
