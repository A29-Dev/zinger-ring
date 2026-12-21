import { randomUUID } from 'node:crypto';
import type { Cue, CueItem, RoomSettings } from '@zinger/shared';
import type { Game, Seat } from '../game/game';
import { FALLBACK_HOT_SEATS, fallback } from './fallback';
import type { Voicebox } from './tts';
import { CAST, MC, TTS_FAST, TTS_RICH } from './voices';
import { HotSeatAsk, HotSeatReact, Improv, Line, Reaction, type Writer } from './writer';

export interface DirectorDeps {
  game: () => Game | null;
  settings: () => RoomSettings;
  seats: () => Seat[];
  emit: (cue: Cue) => void;
  flush: () => void;
  hostOnline: () => boolean;
}

/** How long the MC may keep the floor in each moment before the game moves on regardless. */
const CAPS = { roundIntro: 25_000, voting: 25_000, poolVoting: 50_000, reveal: 60_000, scores: 75_000 };
const HOT_SEAT_MS = 20_000;
/** An improv scene follows the third answer of every four. */
const IMPROV_EVERY = 4;

const url = (id: string) => `/tts/${id}.mp3`;
const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

/**
 * The live MC. Listens to the game's phases, has Claude write what to say, has ElevenLabs say it,
 * and holds the game's timer while the host plays it. Everything is best effort: if a line is
 * late or fails, the show carries on without it.
 */
export class Director {
  private epoch = 0;
  private waiting = new Map<string, () => void>();
  private said: string[] = [];
  private moments: string[] = [];
  private reads = new Map<string, Promise<CueItem | null>>();
  private improvs = new Map<string, Promise<{ items: CueItem[]; seconds: number } | null>>();
  private hotSeated = new Set<string>();
  private hotSeatAnswer: ((text: string | null) => void) | null = null;
  private opened = false;
  private stopped = false;

  constructor(
    private deps: DirectorDeps,
    private voice: Voicebox,
    private writer: Writer,
  ) {}

  stop() {
    this.stopped = true;
    this.epoch++;
    for (const done of this.waiting.values()) done();
    this.waiting.clear();
  }

  cueDone(id: string) {
    this.waiting.get(id)?.();
  }

  onHotSeatAnswer(_playerId: string, text: string | null) {
    this.hotSeatAnswer?.(text);
  }

  onPhase() {
    const g = this.deps.game();
    if (!g || this.stopped || !this.deps.hostOnline()) return;
    const ep = ++this.epoch;
    if (this.waiting.size) this.deps.flush();
    for (const done of this.waiting.values()) done();
    this.waiting.clear();
    this.hotSeatAnswer?.(null);
    const run = (f: (g: Game, ep: number) => Promise<void>) =>
      f(g, ep).catch((e) => console.warn('[director]', g.phase, e instanceof Error ? e.message : e));
    switch (g.phase) {
      case 'promptWriting':
        return void run((g, ep) => this.promptWriting(g, ep));
      case 'roundIntro':
        return void run((g, ep) => this.roundIntro(g, ep));
      case 'writing':
        return void this.play(ep, [{ type: 'baked', name: 'vo_writing' }], 'read');
      case 'voting':
        return void run((g, ep) => this.voting(g, ep));
      case 'reveal':
        return void run((g, ep) => this.reveal(g, ep));
      case 'scores':
        return void run((g, ep) => this.scores(g, ep));
      case 'gameOver':
        return void run((g, ep) => this.finale(g, ep));
    }
  }

  // ---------- moments ----------

  /** Write-your-own: the MC opens the show while everyone writes prompts. The timer keeps running. */
  private async promptWriting(g: Game, ep: number) {
    this.opened = true;
    void this.play(ep, [{ type: 'baked', name: 'vo_open' }, { type: 'baked', name: 'stinger_round' }], 'open');
    const task =
      'Tonight the players write the prompts themselves: five each, on their phones, right now. Hype it up in two short sentences, and warn them that whatever they write, their friends will have to answer.';
    const out = await this.writer.write(Line, { ...this.style(true), context: this.context(g), task });
    const line = out?.line ?? fallback('promptWriting', {});
    const item = await this.say(line, TTS_RICH, 2);
    if (item) await this.play(ep, [item], 'roundIntro');
  }

  private async roundIntro(g: Game, ep: number) {
    const token = g.hold(CAPS.roundIntro);
    const opening: CueItem[] = [];
    if (!this.opened) {
      this.opened = true;
      opening.push({ type: 'baked', name: 'vo_open' });
    }
    opening.push({ type: 'baked', name: 'stinger_round' });
    void this.play(ep, opening, 'open');
    const total = g.view().totalRounds;
    const task =
      g.kind === 'bonus'
        ? 'Announce the BONUS round, called Backwards: everyone gets the same ANSWER on their phone and has to write the question that leads to it. Then everyone votes for their favourite question. Explain it in two quick, funny sentences.'
        : g.kind === 'final'
          ? 'Announce the FINAL round: everyone answers the same prompt, then each player hands out three votes (no more than two on one answer, never their own). It is worth huge points and anyone can still win. Build the drama, needle the leader, and give the person in last place false hope.'
          : `Announce round ${g.mainRound}${total === 'unlimited' ? '' : ` of ${total}`} (points x${Math.min(g.mainRound, 3)}). ${
              g.mainRound === 1 ? 'Tease the players by name before anyone has scored.' : 'Needle whoever is losing and warn whoever is winning.'
            } Then tell them their prompts are on their phones.`;
    const out = await this.writer.write(Line, { ...this.style(true), context: this.context(g), task });
    const line = out?.line ?? fallback(g.kind === 'main' ? 'roundIntro' : g.kind, { round: g.mainRound });
    const item = await this.say(line, TTS_RICH, 2);
    if (item) await this.play(ep, [item], 'roundIntro');
    if (ep === this.epoch) g.release(token, 600);
  }

  private async voting(g: Game, ep: number) {
    const m = g.matchupDetail();
    if (!m) return;
    if (m.index === 0) this.prepareRound(g);
    const token = g.hold(g.kind === 'main' ? CAPS.voting : CAPS.poolVoting);
    const read = await withTimeout(this.reads.get(m.id) ?? Promise.resolve(null), 8000);
    const items: CueItem[] = [{ type: 'baked', name: 'ui_whoosh' }];
    if (read) items.push(read);
    if (m.index === 0 && g.round === 1) items.push({ type: 'baked', name: 'vo_vote' });
    if (g.kind === 'final') items.push({ type: 'baked', name: 'stinger_round' });
    await this.play(ep, items, 'read');
    if (ep === this.epoch) g.release(token);
  }

  /** When answers lock: start voicing every read-out, and write the round's improv scenes. */
  private prepareRound(g: Game) {
    for (let i = 0; i < g.matchupCount; i++) {
      const m = g.matchupDetail(i)!;
      const texts = m.answers.map((x) => `"${x.text}"`);
      const text =
        g.kind === 'bonus'
          ? `The answer was: ${m.prompt}. And your questions were... ${texts.join(' ... ')}`
          : g.kind === 'final'
            ? `${m.prompt} ... ${texts.join(' ... ')}. Three votes each. Spend them wisely.`
            : `${m.prompt} ... ${texts[0]} ... or ... ${texts[1]}`;
      // The first one is needed right now, so it uses the fast model.
      this.reads.set(m.id, this.say(text, i === 0 ? TTS_FAST : TTS_RICH, i === 0 ? 3 : 1));
      if (i % IMPROV_EVERY === 2) this.improvs.set(m.id, this.makeImprov(g, i));
    }
  }

  private async reveal(g: Game, ep: number) {
    const m = g.matchupDetail();
    if (!m?.results) return;
    const token = g.hold(CAPS.reveal);
    if (g.kind !== 'main') return this.poolReveal(g, ep, token);
    const [ra, rb] = m.results;
    const sweep = m.results.find((r) => r.sweep);
    const flop = m.results.find((r) => r.votes + r.audienceVotes === 0 && !r.isSafety);
    const safety = m.results.find((r) => r.isSafety);
    const tie = ra.points === rb.points;
    const winner = ra.points >= rb.points ? ra : rb;
    const stinger = sweep ? 'stinger_sweep' : safety ? 'stinger_safety' : flop ? 'stinger_flop' : tie ? 'stinger_tie' : 'stinger_reveal';
    void this.play(ep, [{ type: 'baked', name: stinger }], 'reaction');

    const name = (id: string) => this.name(id);
    const desc = m.answers
      .map((a, i) => {
        const r = m.results![i];
        return `${name(a.playerId)} wrote "${a.text}"${a.isSafety ? ' (a safety answer: they ran out of time)' : ''}: ${r.votes} vote(s)${
          r.audienceVotes ? ` plus ${r.audienceVotes} audience` : ''
        }, ${r.points} points${r.sweep ? ', SWEEP' : ''}`;
      })
      .join('\n');
    const out = await this.writer.write(Reaction, {
      ...this.style(false),
      context: this.context(g),
      task: `The votes are in for the prompt "${m.prompt}".\n${desc}\nReact to this result in one or two sentences, roasting the specific answers. Also pick a crowd reaction and, if it helps the joke, a sound effect.`,
    });
    const line =
      out?.line ??
      (sweep
        ? fallback('sweep', { name: name(sweep.playerId) })
        : safety
          ? fallback('safety', { name: name(safety.playerId) })
          : flop
            ? fallback('flop', { name: name(flop.playerId) })
            : tie
              ? fallback('tie')
              : fallback('win', { name: name(winner.playerId) }));
    this.moment(`"${m.prompt}": ${m.answers.map((a) => `${name(a.playerId)} said "${a.text}"`).join(', ')}; ${tie ? 'tie' : `${name(winner.playerId)} won`}${sweep ? ' with a sweep' : ''}.`);
    const [voiceItem, sfxItem] = await Promise.all([
      this.say(line, TTS_FAST, 3),
      out?.sfx ? this.effect(out.sfx, 3) : Promise.resolve(null),
    ]);
    const items: CueItem[] = [];
    if (voiceItem) items.push(voiceItem);
    if (sfxItem) items.push(sfxItem);
    if (out && out.crowd !== 'none') items.push({ type: 'baked', name: `crowd_${out.crowd}` });
    if (items.length) await this.play(ep, items, 'reaction');

    const improv = this.improvs.get(m.id);
    if (improv && ep === this.epoch) {
      const scene = await withTimeout(improv, 15_000);
      if (scene && ep === this.epoch) {
        // The whole scene plays out: hold the game for as long as it runs, plus room for slow loading.
        const capMs = (scene.seconds + 25) * 1000;
        g.extendHold(token, capMs);
        await this.play(ep, scene.items, 'improv', capMs);
      }
    }
    if (ep === this.epoch) g.release(token, 1500);
  }

  /** Bonus and final: every answer at once, so react to the winner, the flops and the room. */
  private async poolReveal(g: Game, ep: number, token: number) {
    const m = g.matchupDetail()!;
    const results = m.results!;
    const top = Math.max(...results.map((r) => r.points));
    const winners = results.filter((r) => r.points === top && top > 0);
    void this.play(ep, [{ type: 'baked', name: g.kind === 'final' ? 'stinger_winner' : 'stinger_reveal' }], 'reaction');
    const desc = m.answers
      .map((a, i) => {
        const r = results[i];
        return `${this.name(a.playerId)} wrote "${a.text}"${a.isSafety ? ' (safety answer)' : ''}: ${r.votes + r.audienceVotes} vote(s), ${r.points} points`;
      })
      .join('\n');
    const winnerNames = winners.map((w) => this.name(w.playerId)).join(' and ') || 'nobody';
    const out = await this.writer.write(Reaction, {
      ...this.style(false),
      context: this.context(g),
      task:
        g.kind === 'bonus'
          ? `Backwards round results. The answer was "${m.prompt}". The questions:\n${desc}\nCrown the best question (${winnerNames}), roast the worst one, in two sentences. Pick a crowd reaction and, if it helps the joke, a sound effect.`
          : `FINAL round results for "${m.prompt}":\n${desc}\nThe top answer was ${winnerNames}'s. React in two sentences: hype the best answer, roast the one nobody voted for. Do not announce the overall game winner yet, that comes next.`,
    });
    const line = out?.line ?? fallback('win', { name: winnerNames });
    this.moment(`${g.kind === 'bonus' ? 'Backwards round' : 'Final round'} "${m.prompt}": best answer by ${winnerNames}.`);
    const [voiceItem, sfxItem] = await Promise.all([
      this.say(line, TTS_FAST, 3),
      out?.sfx ? this.effect(out.sfx, 3) : Promise.resolve(null),
    ]);
    const items: CueItem[] = [];
    if (voiceItem) items.push(voiceItem);
    if (sfxItem) items.push(sfxItem);
    if (out && out.crowd !== 'none') items.push({ type: 'baked', name: `crowd_${out.crowd}` });
    if (items.length) await this.play(ep, items, 'reaction');
    if (ep === this.epoch) g.release(token, 2500);
  }

  private async makeImprov(g: Game, index: number): Promise<{ items: CueItem[]; seconds: number } | null> {
    const m = g.matchupDetail(index)!;
    const answers = m.answers.map((a) => `${this.name(a.playerId)}: "${a.text}"`).join(' / ');
    const out = await this.writer.write(Improv, {
      ...this.style(true),
      maxTokens: 900,
      context: this.context(g),
      task: `Time for an improv scene! The prompt was "${m.prompt}" and the answers were ${answers}. Invent a ridiculous 20-second scene that takes one of these answers literally and runs with it. Introduce it, cast two characters from the voice list, write the scene, and add your one-liner afterwards. Do not reveal who wrote which answer in the intro (the vote may still be on); you can name the answer itself.`,
    });
    if (!out) return null;
    const lines = out.lines.map((l) => ({ speaker: out.cast[l.who].name, voice: CAST[out.cast[l.who].voice].voiceId, text: l.text }));
    const [intro, scene, outro] = await Promise.all([
      this.say(out.intro, TTS_RICH, 0),
      this.voice
        .dialogue(lines.map((l) => ({ text: l.text, voice_id: l.voice })), 0)
        .then((id): CueItem => ({
          type: 'scene',
          url: url(id),
          title: out.title,
          cast: out.cast.map((c) => ({ name: c.name, blurb: c.blurb })),
          lines: lines.map(({ speaker, text }) => ({ speaker, text })),
        }))
        .catch(() => null),
      this.say(out.outro, TTS_RICH, 0),
    ]);
    if (!scene) return null;
    const items: CueItem[] = [
      { type: 'baked', name: 'stinger_improv' },
      ...(intro ? [intro] : []),
      scene,
      { type: 'baked', name: 'crowd_laugh' },
      ...(outro ? [outro] : []),
    ];
    // How long it all plays: clips are 128 kbps MP3 (16,000 bytes a second), plus the stinger and laugh.
    const seconds =
      items.reduce((t, it) => {
        if (!('url' in it)) return t + 4;
        const id = it.url.match(/([a-f0-9]{32})\.mp3$/)?.[1];
        const bytes = id ? this.voice.get(id)?.length ?? 0 : 0;
        return t + (bytes ? bytes / 16_000 : 15);
      }, 0) + 2;
    return { items, seconds };
  }

  private async scores(g: Game, ep: number) {
    const token = g.hold(CAPS.scores);
    const total = this.deps.settings().mainRounds;
    const last = g.kind !== 'main' || g.view().endAfterRound || (total !== 'unlimited' && g.mainRound >= total);
    const choosing = g.awaitingHost;
    const humans = this.deps.seats().filter((s) => s.role === 'player' && !s.isBot && s.online);
    const pool = humans.length ? humans : this.deps.seats().filter((s) => s.role === 'player');
    const fresh = pool.filter((s) => !this.hotSeated.has(s.id));
    const target = !last && pool.length ? (fresh.length ? fresh : pool)[Math.floor(Math.random() * (fresh.length || pool.length))] : null;

    const ctx = this.context(g);
    const [scoreOut, askOut] = await Promise.all([
      this.writer.write(Line, {
        ...this.style(false),
        context: ctx,
        task:
          g.kind === 'bonus'
            ? 'The bonus round is done and only the FINAL is left, worth huge points. Size up the scoreboard in one or two sentences: who can still steal it?'
            : last
              ? 'The main rounds are over. Size up the scoreboard in one or two sentences and tease what comes next (bonus or final round), without naming a winner.'
              : choosing
                ? 'Comment on the scoreboard after this round in one sentence, then ask the host whether they want another round or to head to the grand finale.'
                : 'Comment on the scoreboard after this round: who is cooking, who is drowning. One or two sentences.',
      }),
      target
        ? this.writer.write(HotSeatAsk, {
            ...this.style(false),
            context: ctx,
            task: `Put ${target.name} in the hot seat. Choose "word" (ask for one single word) or "opinion" (ask what they think about something). Make it about them or something from the show so far.`,
          })
        : Promise.resolve(null),
    ]);
    const scoreItem = await this.say(scoreOut?.line ?? fallback('scores'), TTS_FAST, 3);
    if (scoreItem) await this.play(ep, [scoreItem], 'scores');

    if (target && ep === this.epoch) {
      this.hotSeated.add(target.id);
      const ask = askOut ?? (() => {
        const f = FALLBACK_HOT_SEATS[Math.floor(Math.random() * FALLBACK_HOT_SEATS.length)];
        return { ...f, spoken: f.spoken.replace('{name}', target.name) };
      })();
      const askItem = await this.say(ask.spoken, TTS_FAST, 3);
      await this.play(ep, [{ type: 'baked', name: 'stinger_hotseat' }, ...(askItem ? [askItem] : [])], 'hotSeat');
      if (ep !== this.epoch) return;
      const answer = await new Promise<string | null>((resolve) => {
        this.hotSeatAnswer = resolve;
        g.askHotSeat(target.id, ask.kind, ask.onScreen.slice(0, 90), HOT_SEAT_MS);
      });
      this.hotSeatAnswer = null;
      if (ep !== this.epoch) return;
      const react = await this.writer.write(HotSeatReact, {
        ...this.style(false),
        context: ctx,
        task: answer
          ? `You asked ${target.name}: "${ask.onScreen}". They typed: "${answer}". React to it out loud, quoting what they typed.`
          : `You asked ${target.name}: "${ask.onScreen}" and they froze and typed nothing. Mock them for bottling it.`,
      });
      this.moment(answer ? `Hot seat: asked ${target.name} "${ask.onScreen}", they said "${answer}".` : `Hot seat: ${target.name} bottled it and said nothing.`);
      const line = react?.line ?? fallback('hotSeatReact', { name: target.name });
      const [v, fx] = await Promise.all([this.say(line, TTS_FAST, 3), react?.sfx ? this.effect(react.sfx, 3) : Promise.resolve(null)]);
      await this.play(ep, [v, fx, { type: 'baked', name: 'crowd_laugh' } as CueItem].filter((x): x is CueItem => !!x), 'hotSeatReact');
      g.clearHotSeat();
    }
    if (ep === this.epoch) g.release(token, 2500);
  }

  private async finale(g: Game, ep: number) {
    void this.play(ep, [{ type: 'baked', name: 'stinger_winner' }], 'finale');
    const ranked = [...g.scores].sort((a, b) => b[1] - a[1]);
    const winner = ranked[0] ? this.name(ranked[0][0]) : 'Nobody';
    const out = await this.writer.write(Line, {
      ...this.style(true),
      context: this.context(g),
      task: `The game is over and ${winner} has won. Crown them in two or three sentences, roast the runner-up and whoever came last by name, and call back to something from tonight.`,
    });
    const item = await this.say(out?.line ?? fallback('finale', { name: winner }), TTS_RICH, 3);
    await this.play(ep, [...(item ? [item] : []), { type: 'baked', name: 'vo_bye' }], 'finale');
  }

  // ---------- helpers ----------

  private style(rich: boolean) {
    return { rating: this.deps.settings().rating, richTags: rich && TTS_RICH === 'eleven_v3' };
  }

  private name(id: string) {
    return this.deps.seats().find((s) => s.id === id)?.name ?? 'Someone';
  }

  private context(g: Game) {
    const total = this.deps.settings().mainRounds;
    const where =
      g.kind === 'bonus'
        ? 'BONUS ROUND (Backwards: players write the question for a given answer)'
        : g.kind === 'final'
          ? 'FINAL ROUND (everyone answers one prompt, 3 votes each, huge points)'
          : `ROUND ${g.mainRound}${total === 'unlimited' ? ' (unlimited mode)' : ` of ${total}`} (points x${Math.min(g.mainRound, 3)})`;
    const players = this.deps
      .seats()
      .filter((s) => s.role === 'player')
      .map((s) => ({ name: s.name, score: g.scores.get(s.id) ?? 0 }))
      .sort((a, b) => b.score - a.score)
      .map((p, i) => `${i + 1}. ${p.name}: ${p.score}`)
      .join('\n');
    return [
      where,
      `SCOREBOARD\n${players}`,
      this.moments.length ? `WHAT HAS HAPPENED\n${this.moments.slice(-10).map((m) => `- ${m}`).join('\n')}` : '',
      this.said.length ? `THINGS YOU HAVE ALREADY SAID (do not repeat them)\n${this.said.slice(-8).map((s) => `- ${s}`).join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  private moment(text: string) {
    this.moments.push(text);
    if (this.moments.length > 30) this.moments.shift();
  }

  /** Voice an MC line. Returns null if speech fails. */
  private async say(text: string, model: string, prio: number): Promise<CueItem | null> {
    this.said.push(text);
    if (this.said.length > 20) this.said.shift();
    try {
      const id = await this.voice.speak(text, MC.voiceId, model, prio);
      return { type: 'voice', url: url(id), speaker: MC.name, text: text.replace(/\[[a-z ]+\]\s*/gi, ''), mc: true };
    } catch (e) {
      console.warn('[director] speech failed:', e instanceof Error ? e.message : e);
      return null;
    }
  }

  private async effect(prompt: string, prio: number): Promise<CueItem | null> {
    try {
      const id = await withTimeout(this.voice.sfx(prompt, 2.5, prio), 6000);
      return id ? { type: 'sfx', url: url(id), label: prompt } : null;
    } catch {
      return null;
    }
  }

  /** Send a cue to the host and wait until it has played (or a cap passes, or the moment is over). */
  private play(ep: number, items: CueItem[], kind: Cue['kind'], capMs?: number): Promise<void> {
    if (ep !== this.epoch || !items.length || !this.deps.hostOnline()) return Promise.resolve();
    const cue: Cue = { id: randomUUID(), kind, items };
    this.deps.emit(cue);
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(t);
        this.waiting.delete(cue.id);
        resolve();
      };
      const t = setTimeout(done, capMs ?? (kind === 'improv' ? 50_000 : 30_000));
      this.waiting.set(cue.id, done);
    });
  }
}
