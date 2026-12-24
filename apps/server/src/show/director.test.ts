import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomSettings, type Cue } from '@zinger/shared';
import { Game, type Seat } from '../game/game';
import { Director } from './director';
import { EventBag } from './events';
import { Court, HotSeatAsk, Improv, Reaction, Verdict, type Writer } from './writer';
import type { Voicebox } from './tts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const seats: Seat[] = ['Sam', 'Priya', 'Jonno'].map((name, i) => ({ id: `p${i}`, name, isBot: false, role: 'player', online: true }));

/** A whole game with stand-ins for Claude, ElevenLabs and the host (which plays every cue at once). */
function show(settings: Partial<RoomSettings> = {}) {
  const cues: Cue[] = [];
  const tasks: string[] = [];
  const s = RoomSettings.parse({ mainRounds: 1, bonusRound: false, finalRound: false, ...settings });
  const writer = {
    castReads: async (_p: string, a: string[]) => a.map(() => ({ voice: 'pirate', delivery: '' })),
    write: async (schema: unknown, o: { task: string }) => {
      tasks.push(o.task);
      if (schema === Improv)
        return { intro: 'intro', title: 'T', cast: [{ name: 'A', voice: 'diva', blurb: '' }], lines: [{ who: 0, text: 'x' }, { who: 1, text: 'y' }, { who: 0, text: 'z' }], outro: 'outro' };
      if (schema === Court) return { intro: 'All rise', judge: 'Judge Test', charge: 'You are charged', onScreen: 'How do you plead?' };
      if (schema === Verdict) return { line: 'GUILTY' };
      if (schema === Reaction) return { line: 'ha', sfx: null, crowd: 'none' };
      if (schema === HotSeatAsk) return null;
      return { line: 'line' };
    },
  } as unknown as Writer;
  let n = 0;
  const clip = async () => (n++).toString(16).padStart(32, '0');
  const voice = { speak: clip, dialogue: clip, sfx: clip, get: () => null } as unknown as Voicebox;
  const plead = vi.fn();
  const director: Director = new Director(
    { game: () => game, settings: () => s, seats: () => seats, flush: () => {}, hostOnline: () => true, emit: (c) => (cues.push(c), setTimeout(() => director.cueDone(c.id), 10)) },
    voice,
    writer,
  );
  let i = 0;
  const game: Game = new Game(s, {
    seats: () => seats,
    onPhase: () => director.onPhase(),
    onHotSeatAnswer: (id, t) => director.onHotSeatAnswer(id, t),
    prompts: { take: (k) => Array.from({ length: k }, () => `Prompt ${i++}`) },
    safetyAnswer: () => 'safety',
    onChange: () => {
      director.warmReads();
      for (const seat of seats) {
        const y = game.youView(seat);
        if (y.hotSeat?.kind === 'plea' && !plead.mock.calls.length) {
          plead(seat.name);
          setTimeout(() => game.answerHotSeat(seat.id, 'Not me'), 1000);
        }
      }
    },
  });
  const play = async () => {
    game.start();
    for (let t = 0; t < 4000 && game.phase !== 'gameOver'; t++) {
      if (game.phase === 'writing') for (const seat of seats) for (const p of game.youView(seat).prompts) if (!p.answered) game.submitAnswer(seat.id, p.id, `[whispers] ${seat.name} says`);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(game.phase).toBe('gameOver');
  };
  return { cues, tasks, plead, play };
}

describe('the show', () => {
  it('runs Comedy Court: charge, plea on the phone, then a verdict that uses it', async () => {
    vi.spyOn(EventBag.prototype, 'draw').mockReturnValue('court');
    const { cues, tasks, plead, play } = show();
    await play();
    expect(plead).toHaveBeenCalled();
    expect(tasks.some((t) => t.includes('They pleaded: "Not me"'))).toBe(true);
    const spoken = cues.flatMap((c) => c.items).filter((x) => x.type === 'voice');
    const at = (t: string) => spoken.findIndex((x) => x.text === t);
    expect(at('You are charged')).toBeGreaterThan(-1);
    expect(at('GUILTY')).toBeGreaterThan(at('You are charged'));
    expect(spoken[at('GUILTY')]).toMatchObject({ speaker: 'Judge Test', mc: false });
  });

  it('plays scenes on two of three matchups, and none with events off', async () => {
    vi.spyOn(EventBag.prototype, 'draw').mockReturnValue('news');
    const scenes = (cs: Cue[]) => cs.flatMap((c) => c.items).filter((x) => x.type === 'scene');
    const on = show();
    await on.play();
    expect(scenes(on.cues)).toHaveLength(2);
    expect(scenes(on.cues)[0]).toMatchObject({ event: 'news' });
    const off = show({ events: false });
    await off.play();
    expect(scenes(off.cues)).toHaveLength(0);
  });
});
