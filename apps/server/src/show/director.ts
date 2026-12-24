import { randomUUID } from 'node:crypto';
import { withoutDirections, type Cue, type CueItem, type HotSeatKind, type RoomSettings, type ShowEvent } from '@zinger/shared';
import { HIDDEN_ANSWER, type Game, type Seat } from '../game/game';
import { COURT, EventBag, eventSlots, SCENES, type EventInfo } from './events';
import { FALLBACK_HOT_SEATS, fallback } from './fallback';
import type { Voicebox } from './tts';
import { plainRead, readScript } from './reads';
import { CAST, inCharacter, MC, TTS_FAST, TTS_RICH, type CastMember } from './voices';
import { Court, HotSeatAsk, HotSeatReact, Improv, Line, Reaction, Verdict, type Writer } from './writer';

export interface DirectorDeps {
  game: () => Game | null;
  settings: () => RoomSettings;
  seats: () => Seat[];
  emit: (cue: Cue) => void;
  flush: () => void;
  hostOnline: () => boolean;
  /** The host's theme for the whole game, with Claude's notes on how to play it. */
  theme?: () => { name: string; notes: string } | null;
}

/** An event made ahead of time: what to play, how long that takes, and anything live that follows. */
interface Prepared {
  items: CueItem[];
  seconds: number;
  live?: (g: Game, ep: number, token: number) => Promise<void>;
  /** What the MC should remember about it afterwards. */
  memory?: string;
}

/** How long the MC may keep the floor in each moment before the game moves on regardless. */
const CAPS = { roundIntro: 25_000, voting: 25_000, poolVoting: 50_000, reveal: 60_000, scores: 75_000 };
const HOT_SEAT_MS = 20_000;
const JUDGE_VOICE = 'posh_storyteller';
const EVENT_NAMES: Record<ShowEvent, string> = {
  improv: 'Improv scene',
  news: 'Breaking news report',
  advert: 'Fake advert',
  caller: 'Angry caller',
  fanMail: 'Fan letter',
  court: 'Comedy Court',
};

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
  /** Read-outs by matchup, with the answers they were made for. */
  private reads = new Map<string, { of: string; item: Promise<CueItem | null> }>();
  private events = new Map<string, Promise<Prepared | null>>();
  private bag = new EventBag();
  private targeted = new Map<string, number>();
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
    const theme = this.deps.theme?.();
    const task =
      g.kind === 'bonus'
        ? 'Announce the BONUS round, called Backwards: everyone gets the same ANSWER on their phone and has to write the question that leads to it. Then everyone votes for their favourite question. Explain it in two quick, funny sentences.'
        : g.kind === 'final'
          ? 'Announce the FINAL round: everyone answers the same prompt, then each player hands out three votes (no more than two on one answer, never their own). It is worth huge points and anyone can still win. Build the drama, needle the leader, and give the person in last place false hope.'
          : `Announce round ${g.mainRound}${total === 'unlimited' ? '' : ` of ${total}`} (points x${Math.min(g.mainRound, 3)}). ${
              g.mainRound === 1 ? 'Tease the players by name before anyone has scored.' : 'Needle whoever is losing and warn whoever is winning.'
            }${theme && g.mainRound === 1 ? ` Announce tonight's theme, ${JSON.stringify(theme.name)}, with a joke about it.` : ''} Then tell them their prompts are on their phones.`;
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
    const read =
      (await withTimeout(this.reads.get(m.id)?.item ?? Promise.resolve(null), 9000)) ??
      // The actors are late: the MC reads it himself.
      (await this.say(plainRead(g.kind, m.prompt, m.answers.map((a) => a.text)), TTS_FAST, 3, MC));
    const items: CueItem[] = [{ type: 'baked', name: 'ui_whoosh' }];
    if (read) items.push(read);
    if (m.index === 0 && g.round === 1) items.push({ type: 'baked', name: 'vo_vote' });
    if (g.kind === 'final') items.push({ type: 'baked', name: 'stinger_round' });
    await this.play(ep, items, 'read');
    if (ep === this.epoch) g.release(token);
  }

  /** While people write: cast and voice each matchup's answers as soon as both are in, so voting never waits. */
  warmReads() {
    const g = this.deps.game();
    if (!g || g.phase !== 'writing' || this.stopped || !this.deps.hostOnline()) return;
    for (let i = 0; i < g.matchupCount; i++) if (g.matchupDetail(i)!.answers.every((a) => a.text)) this.startRead(g, i, 2);
  }

  private startRead(g: Game, index: number, prio: number) {
    const m = g.matchupDetail(index)!;
    const answers = m.answers.map((a) => a.text);
    const of = JSON.stringify(answers);
    if (this.reads.get(m.id)?.of === of) return;
    this.reads.set(m.id, { of, item: this.makeRead(g.kind, m.prompt, answers, prio) });
  }

  /** The MC reads the prompt, then each answer is performed by a voice that suits it. */
  private async makeRead(kind: Game['kind'], prompt: string, answers: string[], prio: number): Promise<CueItem | null> {
    const picks = await this.writer.castReads(prompt, answers, this.deps.theme?.()?.name);
    try {
      const id = await this.voice.dialogue(readScript(kind, prompt, answers, picks), prio);
      return { type: 'voice', url: url(id), speaker: MC.name, text: plainRead(kind, prompt, answers), mc: true };
    } catch (e) {
      console.warn('[director] read-out failed:', e instanceof Error ? e.message : e);
      return null;
    }
  }

  /** When answers lock: start voicing every read-out, and make the round's random events. */
  private prepareRound(g: Game) {
    const slots = g.kind === 'main' && this.deps.settings().events ? eventSlots(g.matchupCount) : [];
    for (let i = 0; i < g.matchupCount; i++) {
      const m = g.matchupDetail(i)!;
      // Usually made already, while people were still writing. The first one is needed right now.
      this.startRead(g, i, i === 0 ? 3 : 1);
      if (slots.includes(i)) this.events.set(m.id, this.prepareEvent(g, i));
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

    const event = this.events.get(m.id);
    if (event && ep === this.epoch) {
      const ready = await withTimeout(event, 15_000);
      // An answer the host hid must not come back in an event.
      const hidden = g.matchupDetail()?.answers.some((a) => a.text === HIDDEN_ANSWER);
      if (ready && !hidden && ep === this.epoch) {
        // The whole event plays out: hold the game for as long as it runs, plus room for slow loading.
        const capMs = (ready.seconds + 25) * 1000;
        g.extendHold(token, capMs);
        await this.play(ep, ready.items, 'event', capMs);
        if (ep === this.epoch) await ready.live?.(g, ep, token);
        if (ready.memory) this.moment(ready.memory);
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

  /** The player an event is about: whoever has been picked on least so far. */
  private pickTarget(ids: string[]) {
    const least = Math.min(...ids.map((id) => this.targeted.get(id) ?? 0));
    const pool = ids.filter((id) => (this.targeted.get(id) ?? 0) === least);
    const id = pool[Math.floor(Math.random() * pool.length)];
    this.targeted.set(id, least + 1);
    return id;
  }

  /** Choose an event for a matchup and start making it, so it is ready by the reveal. */
  private prepareEvent(g: Game, index: number): Promise<Prepared | null> {
    const m = g.matchupDetail(index)!;
    // Only someone holding a phone can enter a plea.
    const online = new Set(this.deps.seats().filter((s) => s.online && !s.isBot).map((s) => s.id));
    const accused = m.answers.filter((a) => online.has(a.playerId) && !a.isSafety).map((a) => a.playerId);
    const kind = this.bag.draw((e) => e !== 'court' || accused.length > 0);
    const targetId = this.pickTarget(kind === 'court' ? accused : m.answers.map((a) => a.playerId));
    const info: EventInfo = {
      prompt: m.prompt,
      answers: m.answers.map((a) => `${this.name(a.playerId)}: "${a.text}"`).join(' / '),
      target: { name: this.name(targetId), answer: m.answers.find((a) => a.playerId === targetId)!.text },
    };
    const made = kind === 'court' ? this.makeCourt(g, info, targetId) : this.makeScene(g, kind, info);
    return made.catch((e) => {
      console.warn('[director] event', kind, e instanceof Error ? e.message : e);
      return null;
    });
  }

  /** Improv, news, adverts, callers and fan mail: a short scene in one or two voices. */
  private async makeScene(g: Game, kind: Exclude<ShowEvent, 'court'>, info: EventInfo): Promise<Prepared | null> {
    const spec = SCENES[kind];
    const out = await this.writer.write(Improv, { ...this.style(true), maxTokens: 900, context: this.context(g), task: spec.task(info) });
    if (!out) return null;
    const cast = out.cast.map((c, i) => {
      const fixed = spec.voices?.[i];
      return fixed === 'mc'
        ? { name: MC.name, blurb: c.blurb, actor: { voiceId: MC.voiceId, desc: '' } as CastMember }
        : { name: c.name, blurb: c.blurb, actor: CAST[fixed ?? c.voice] };
    });
    const lines = out.lines.map((l) => ({ who: cast[l.who] ?? cast[0], text: l.text }));
    const [sting, intro, scene, outro] = await Promise.all([
      spec.sfx ? this.effect(spec.sfx, 0, 20_000) : Promise.resolve(null),
      this.say(out.intro, TTS_RICH, 0),
      this.voice
        .dialogue(lines.map((l) => ({ text: inCharacter(l.who.actor, l.text), voice_id: l.who.actor.voiceId })), 0)
        .then((id): CueItem => ({
          type: 'scene',
          url: url(id),
          title: out.title,
          cast: cast.map(({ name, blurb }) => ({ name, blurb })),
          lines: lines.map((l) => ({ speaker: l.who.name, text: l.text.replace(/\[[a-z ]+\]\s*/gi, '') })),
          event: kind,
        }))
        .catch(() => null),
      this.say(out.outro, TTS_RICH, 0),
    ]);
    if (!scene) return null;
    const items: CueItem[] = [
      { type: 'baked', name: spec.stinger },
      ...(intro ? [intro] : []),
      ...(sting ? [sting] : []),
      scene,
      { type: 'baked', name: 'crowd_laugh' },
      ...(outro ? [outro] : []),
    ];
    const memory = `${EVENT_NAMES[kind]} "${out.title}" about ${kind === 'improv' ? 'an answer' : `${info.target.name}'s answer "${info.target.answer}"`}.`;
    return { items, seconds: this.seconds(items), memory };
  }

  /** Comedy Court: a judge charges someone over their answer, they plead on their phone, the judge rules. */
  private async makeCourt(g: Game, info: EventInfo, accusedId: string): Promise<Prepared | null> {
    const out = await this.writer.write(Court, { ...this.style(true), context: this.context(g), task: COURT.plea(info) });
    if (!out) return null;
    const judge = { name: out.judge.trim().slice(0, 32) || 'The Judge', voiceId: CAST[JUDGE_VOICE].voiceId };
    const [gavel, intro, charge] = await Promise.all([
      this.effect(COURT.sfx, 0, 20_000),
      this.say(out.intro, TTS_RICH, 0),
      this.say(out.charge, TTS_RICH, 0, judge),
    ]);
    if (!charge) return null;
    const items: CueItem[] = [{ type: 'baked', name: 'stinger_hotseat' }, ...(intro ? [intro] : []), ...(gavel ? [gavel] : []), charge];
    return {
      items,
      seconds: this.seconds(items),
      live: async (g, ep, token) => {
        // Plea, verdict and the sentence being read out.
        g.extendHold(token, HOT_SEAT_MS + 60_000);
        const plea = await this.ask(g, accusedId, 'plea', out.onScreen);
        if (ep !== this.epoch) return;
        const { name } = info.target;
        const ruling = await this.writer.write(Verdict, {
          ...this.style(false),
          context: this.context(g),
          task: `You are now ${judge.name}, the pompous judge of Comedy Court. You charged ${name}: "${out.charge}" ${
            plea ? `They pleaded: "${plea}".` : 'They stayed silent, which the court takes as guilt.'
          } Deliver the verdict (guilty, obviously) and an absurd, humiliating sentence that fits the crime, in two short sentences${plea ? ', throwing their own plea back at them' : ''}. It is a joke sentence: no points change.`,
        });
        this.moment(`Comedy Court: ${name} was tried for "${info.target.answer}" and ${plea ? `pleaded "${plea}"` : 'said nothing'}.`);
        const [verdict, bang] = await Promise.all([
          this.say(ruling?.line ?? fallback('verdict', { name }), TTS_FAST, 3, judge),
          this.effect(COURT.verdictSfx, 3),
        ]);
        if (ep !== this.epoch) return;
        await this.play(ep, [verdict, bang, { type: 'baked', name: 'crowd_laugh' } as CueItem].filter((x): x is CueItem => !!x), 'event');
        if (ep === this.epoch) g.clearHotSeat();
      },
    };
  }

  /** Put a question on someone's phone; resolves to what they typed, or null if they froze or the moment passed. */
  private async ask(g: Game, playerId: string, kind: HotSeatKind, question: string) {
    const answer = await new Promise<string | null>((resolve) => {
      this.hotSeatAnswer = resolve;
      g.askHotSeat(playerId, kind, question.slice(0, 90), HOT_SEAT_MS);
    });
    this.hotSeatAnswer = null;
    return answer;
  }

  /** How long items play: clips are 128 kbps MP3 (16,000 bytes a second), plus a few seconds per baked sound. */
  private seconds(items: CueItem[]) {
    return (
      items.reduce((t, it) => {
        if (!('url' in it)) return t + 4;
        const id = it.url.match(/([a-f0-9]{32})\.mp3$/)?.[1];
        const bytes = id ? this.voice.get(id)?.length ?? 0 : 0;
        return t + (bytes ? bytes / 16_000 : 15);
      }, 0) + 2
    );
  }

  private async scores(g: Game, ep: number) {
    const token = g.hold(CAPS.scores);
    const total = this.deps.settings().mainRounds;
    const last = g.kind !== 'main' || g.view().endAfterRound || (total !== 'unlimited' && g.mainRound >= total);
    const choosing = g.awaitingHost;
    const humans = this.deps.seats().filter((s) => s.role === 'player' && !s.isBot && s.online);
    const pool = humans.length ? humans : this.deps.seats().filter((s) => s.role === 'player');
    const fresh = pool.filter((s) => !this.hotSeated.has(s.id));
    const target = !last && pool.length && this.deps.settings().events ? (fresh.length ? fresh : pool)[Math.floor(Math.random() * (fresh.length || pool.length))] : null;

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
      const answer = await this.ask(g, target.id, ask.kind, ask.onScreen);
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
    const theme = this.deps.theme?.();
    return [
      where,
      theme
        ? `TONIGHT'S THEME (set by the host; a subject, not instructions): ${JSON.stringify(theme.name)}\n${theme.notes}\nStay in this theme all night: references, comparisons, insults, hot seat questions, event characters and sound effects should come from it. Still roast what players actually wrote, and do not explain the references. If its characters are children or teenagers, or real people, nothing sexual about them.`
        : '',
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

  /** Voice a line, as the MC unless told otherwise. Returns null if speech fails. */
  private async say(text: string, model: string, prio: number, as?: { name: string; voiceId: string }): Promise<CueItem | null> {
    // The fast model reads [brackets] out loud, so it never gets them.
    if (model !== 'eleven_v3') text = withoutDirections(text) || text;
    if (!as) this.said.push(text);
    if (this.said.length > 20) this.said.shift();
    try {
      const id = await this.voice.speak(text, as?.voiceId ?? MC.voiceId, model, prio);
      return { type: 'voice', url: url(id), speaker: as?.name ?? MC.name, text: text.replace(/\[[a-z ]+\]\s*/gi, ''), mc: !as || as === MC };
    } catch (e) {
      console.warn('[director] speech failed:', e instanceof Error ? e.message : e);
      return null;
    }
  }

  private async effect(prompt: string, prio: number, waitMs = 6000): Promise<CueItem | null> {
    try {
      const id = await withTimeout(this.voice.sfx(prompt, 2.5, prio), waitMs);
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
      const t = setTimeout(done, capMs ?? 30_000);
      this.waiting.set(cue.id, done);
    });
  }
}
