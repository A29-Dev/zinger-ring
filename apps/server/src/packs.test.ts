import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isBlocked, PROMPTS_EACH, RoomSettings } from '@zinger/shared';
import { Room } from './room';
import { MemoryStore } from './store';
import { TIMINGS } from './game/game';
import { PromptDeck } from './content/prompts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const avatar = { preset: 'blob', color: '#ff8800' };
const base = { answerSeconds: 30, voteSeconds: 10, bonusRound: false, finalRound: false };

function table(settings: Partial<RoomSettings>, store = new MemoryStore()) {
  const room = new Room('BCDF', RoomSettings.parse({ ...base, ...settings }), 'x', () => {}, store);
  const sam = room.join({ name: 'Sam', avatar, deviceToken: 'dev-sam', socketId: 's1' });
  if (!sam.ok) throw new Error('join failed');
  room.addBots(3);
  return { room, sam: sam.player, store };
}

describe('prompt packs', () => {
  it('lobby prompts are saved to the library and dealt first', async () => {
    const { room, sam, store } = table({ mainRounds: 1 });
    expect(room.addPrompt(sam.id, 'The worst thing to find in a pie')).toEqual({ ok: true, mine: 1 });
    expect(room.addPrompt(sam.id, 'the worst thing to FIND in a pie').ok).toBe(false); // duplicate
    expect(room.addPrompt(sam.id, 'no').ok).toBe(false); // too short
    expect(room.toState().promptCounts[sam.id]).toBe(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.prompts.map((p) => p.text)).toEqual(['The worst thing to find in a pie']);
    room.startGame();
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    const prompts = Array.from({ length: room.game!.matchupCount }, (_, i) => room.game!.matchupDetail(i)!.prompt);
    expect(prompts).toContain('The worst thing to find in a pie');
    // Sam never answers the prompt they wrote.
    const mine = room.game!.promptsFor(sam.id).map((m) => m.prompt);
    expect(mine).not.toContain('The worst thing to find in a pie');
    expect(room.addPrompt(sam.id, 'Too late for this one').ok).toBe(false);
    room.close();
  });

  it('write-your-own: everyone writes 5, the game plays through all of them, then ends', () => {
    const { room, sam } = table({ promptPack: 'writeYourOwn' });
    room.startGame();
    expect(room.game!.phase).toBe('promptWriting');
    expect(room.game!.youView(room.seats().find((s) => s.id === sam.id)!).promptsToWrite).toBe(PROMPTS_EACH);
    vi.advanceTimersByTime(12_000); // bots write theirs
    expect(room.game!.phase).toBe('promptWriting'); // still waiting on Sam
    const mine = ['A bad name for a boat', 'What grandma really keeps in her purse', 'The worst wedding toast opener', 'A terrible thing to yell in a submarine', 'The secret ingredient in gas station sushi'];
    for (const t of mine) expect(room.addPrompt(sam.id, t).ok).toBe(true);
    expect(room.game!.phase).toBe('roundIntro'); // started as soon as the last one landed
    expect(room.roomPrompts).toHaveLength(20);
    expect(room.game!.view().totalRounds).toBe(5); // 20 prompts / 4 matchups a round

    const seen = new Set<string>();
    let rounds = 0;
    for (let i = 0; i < 3000 && room.game!.phase !== 'gameOver'; i++) {
      const g = room.game!;
      if (g.phase === 'writing' && g.kind === 'main') {
        for (let k = 0; k < g.matchupCount; k++) {
          const m = g.matchupDetail(k)!;
          if (!seen.has(m.prompt)) {
            seen.add(m.prompt);
            const author = room.roomPrompts.find((p) => p.text === m.prompt)?.authorId;
            expect(g.promptsFor(author!).map((x) => x.prompt)).not.toContain(m.prompt);
          }
        }
        rounds = g.mainRound;
      }
      vi.advanceTimersByTime(500);
    }
    expect(room.game!.phase).toBe('gameOver');
    expect(rounds).toBe(5);
    expect([...seen].sort()).toEqual(room.roomPrompts.map((p) => p.text).sort());
    room.close();
  });

  it('write-your-own starts on the timer even if someone has not finished', () => {
    const { room, sam } = table({ promptPack: 'writeYourOwn' });
    room.startGame();
    room.addPrompt(sam.id, 'Only one from me');
    vi.advanceTimersByTime(TIMINGS.promptWritingMs + 100);
    expect(room.game!.phase).toBe('roundIntro');
    room.close();
  });

  it('custom pack deals the saved library before the built-in prompts', async () => {
    const store = new MemoryStore();
    await store.addPrompts(
      ['Saved one about cheese', 'Saved two about llamas', 'Saved three about taxes', 'Saved four about socks'].map((text) => ({
        text,
        authorName: 'Ghost',
        rating: 'adult' as const,
        roomCode: 'OLD1',
        gameId: null,
      })),
    );
    const { room } = table({ promptPack: 'custom', mainRounds: 1 }, store);
    await vi.advanceTimersByTimeAsync(0); // library loads
    expect(room.toState().libraryCount).toBe(4);
    room.startGame();
    vi.advanceTimersByTime(TIMINGS.roundIntroMs);
    const prompts = Array.from({ length: room.game!.matchupCount }, (_, i) => room.game!.matchupDetail(i)!.prompt);
    expect(prompts.sort()).toEqual(['Saved four about socks', 'Saved one about cheese', 'Saved three about taxes', 'Saved two about llamas']);
    room.close();
  });

  it('family games only get family-rated library prompts', () => {
    const deck = new PromptDeck('family', Math.random, [], 'custom');
    deck.setLibrary([
      { text: 'Adult saved prompt', authorName: null, rating: 'adult' },
      { text: 'Family saved prompt', authorName: null, rating: 'family' },
    ]);
    expect(deck.take(2)).toContain('Family saved prompt');
    expect(new PromptDeck('family', Math.random, [], 'custom').take(50)).not.toContain('Adult saved prompt');
  });

  it('blocks slurs but not ordinary words that contain them', () => {
    expect(isBlocked('a nazi walks in')).toBe(true);
    expect(isBlocked('Spicy grapes for the raccoon')).toBe(false);
    expect(isBlocked('Worst thing to say at a funeral, damn')).toBe(false);
  });
});
