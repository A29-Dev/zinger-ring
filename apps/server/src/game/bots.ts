import type { Game, Seat } from './game';

/**
 * Plays for bot seats: answers prompts and votes after a human-ish delay.
 * Purely for play-testing alone (`--bots 6`).
 */
export class BotDriver {
  private pending = new Set<string>(); // action keys already scheduled
  private timers = new Set<ReturnType<typeof setTimeout>>();

  constructor(
    private answer: () => string,
    private rng: () => number = Math.random,
  ) {}

  update(game: Game, bots: Seat[], answerSeconds: number) {
    const view = game.view();
    for (const bot of bots) {
      const hs = game.youView(bot).hotSeat;
      if (hs) this.once(`hs:${hs.deadline}:${bot.id}`, 2500 + this.rng() * 3000, () => game.answerHotSeat(bot.id, this.answer()));
      if (view.phase === 'writing') {
        for (const p of game.youView(bot).prompts) {
          if (p.answered) continue;
          // Answer somewhere in the first ~60% of the timer, at most 25s in.
          const max = Math.min(answerSeconds * 600, 25_000);
          this.once(`${p.id}:${bot.id}`, 1500 + this.rng() * max, () => game.submitAnswer(bot.id, p.id, this.answer()));
        }
      } else if (view.phase === 'voting' && view.matchup) {
        const you = game.youView(bot);
        if (!you.canVote || you.votedFor) continue;
        const choice = view.matchup.answers[this.rng() < 0.5 ? 0 : 1].id;
        this.once(`${choice.slice(0, -2)}:vote:${bot.id}`, 1200 + this.rng() * 4000, () => game.vote(bot.id, choice));
      }
    }
  }

  private once(key: string, ms: number, fn: () => void) {
    if (this.pending.has(key)) return;
    this.pending.add(key);
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }

  stop() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}
