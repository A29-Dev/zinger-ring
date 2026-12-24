import type { ShowEvent } from '@zinger/shared';
import { shuffle, type Rng } from '../game/assign';
import type { CastKey } from './voices';

/** What an event's writer gets to work with. The vote has not happened yet when these are written. */
export interface EventInfo {
  prompt: string;
  /** `Name: "answer"` for each side. */
  answers: string;
  /** The player this one is about, and what they wrote. */
  target: { name: string; answer: string };
}

export interface SceneSpec {
  task: (i: EventInfo) => string;
  /** Baked sound that opens it. */
  stinger: string;
  /** A sound effect made once by ElevenLabs, then served from the cache. */
  sfx?: string;
  /** Voices that are fixed, by cast position ("mc" = the MC plays that part). */
  voices?: ('mc' | CastKey)[];
}

/** These run aloud between matchups, so every word costs time. */
const BRISK = 'Keep it FAST: each line under 15 words, 65 words for the whole scene, intro and outro under 12 words each. Cut everything that is not a joke.';
const AFTER = 'It plays right after the votes are revealed, so you may name who wrote what, but you do not know who won: never say who did.';

/** Events performed as a short voiced scene. Court is separate: the accused gets to answer. */
export const SCENES: Record<Exclude<ShowEvent, 'court'>, SceneSpec> = {
  improv: {
    stinger: 'stinger_improv',
    task: (i) =>
      `Time for an improv scene! The prompt was "${i.prompt}" and the answers were ${i.answers}. Invent a ridiculous 20-second scene that takes one of these answers literally and runs with it. Introduce it, cast two characters from the voice list, write the scene, and add your one-liner afterwards. Do not say who wrote which answer in the intro; you can name the answer itself. ${BRISK}`,
  },
  news: {
    stinger: 'stinger_round',
    sfx: 'dramatic breaking news intro sting',
    voices: ['newsreader'],
    task: (i) =>
      `BREAKING NEWS interrupts the show. The prompt was "${i.prompt}" and ${i.target.name} answered "${i.target.answer}". Cast exactly two people: first a deadly serious news anchor, then an eyewitness, expert or relative with a silly name and any other voice. They report ${i.target.name}'s answer as a real unfolding incident, with ${i.target.name} as the culprit: made-up statistics, an official statement, a warning to the public. The straighter they play it, the harder it roasts ${i.target.name}. Four or five lines. Your intro is one line cutting to the newsroom; your outro is one line back in the studio. ${BRISK} ${AFTER}`,
  },
  advert: {
    stinger: 'stinger_reveal',
    sfx: 'cheesy 1990s TV commercial jingle',
    task: (i) =>
      `A word from tonight's sponsor. The prompt was "${i.prompt}" and ${i.target.name} answered "${i.target.answer}". Write a fake TV advert for a terrible invented product or service based on that answer, endorsed by ${i.target.name}. Cast exactly two: first an over-excited presenter, then a customer whose life it has clearly ruined. Four or five lines, ending with side effects or terms and conditions that roast ${i.target.name}. Never use a real brand. Your intro is one line blaming the budget; your outro is one line distancing yourself from the product. ${BRISK} ${AFTER}`,
  },
  caller: {
    stinger: 'ui_whoosh',
    sfx: 'old telephone ringing twice then picked up',
    voices: ['mc'],
    task: (i) =>
      `Someone has phoned in to complain, live on air. The prompt was "${i.prompt}" and ${i.target.name} answered "${i.target.answer}". Cast exactly two: first YOU (${'`'}who${'`'} 0), then the caller, a furious or heartbroken stranger personally affected by that answer: a former teacher, a landlord, the object in the answer, a rival. They demand to speak to ${i.target.name}, and every detail they let slip makes ${i.target.name} look worse. Five or six lines, back and forth, and the caller hangs up on the punchline. Not a dead or ill relative. Your intro is one line taking the call; your outro is one line to ${i.target.name}. ${BRISK} ${AFTER}`,
  },
  fanMail: {
    stinger: 'ui_window_open',
    sfx: 'envelope ripped open and paper unfolding',
    task: (i) =>
      `The postbag is here: ${i.target.name} has one fan. The prompt was "${i.prompt}" and ${i.target.name} answered "${i.target.answer}". Cast exactly one person, the fan, reading out their own letter (every line has ${'`'}who${'`'} 0). They adore ${i.target.name} for completely the wrong reasons, think that answer changed their life, and every compliment is really an insult. It gets steadily more unhinged and ends with a P.S. that is the biggest laugh. Four or five lines. Your intro is one line opening the envelope; your outro is one line of security advice for ${i.target.name}. ${BRISK} ${AFTER}`,
  },
};

export const COURT = {
  sfx: 'courtroom gavel banged three times',
  verdictSfx: 'one loud gavel bang and a crowd gasping',
  plea: (i: EventInfo) =>
    `All rise: COMEDY COURT is in session, and ${i.target.name} is on trial for an answer. The prompt was "${i.prompt}" and they answered "${i.target.answer}". Write your intro, under 12 words, dragging them into the dock, give the judge a silly name, and write the judge's charge: one pompous sentence, under 30 words, accusing ${i.target.name} by name of a ridiculous invented crime based on that exact answer, ending by asking how they plead. Then the question as it appears on their phone. ${AFTER}`,
};

/** Which matchups get an event: every other one, so a round is never more than one matchup away from the next. */
export function eventSlots(count: number, rng: Rng = Math.random): number[] {
  // Small tables start straight away, or a three-player round would only fit one.
  const start = count <= 4 || rng() < 0.5 ? 0 : 1;
  return Array.from({ length: count }, (_, i) => i).filter((i) => i >= start && (i - start) % 2 === 0);
}

/** Deals events in a random order; nothing repeats until every kind has had a turn. */
export class EventBag {
  private left: ShowEvent[] = [];
  private last: ShowEvent | null = null;
  constructor(private rng: Rng = Math.random) {}

  /** The next event; ones that cannot run right now stay in the bag for later. */
  draw(can: (e: ShowEvent) => boolean = () => true): ShowEvent {
    if (!this.left.some(can)) {
      const all: ShowEvent[] = ['improv', 'news', 'advert', 'caller', 'fanMail', 'court'];
      const fresh = shuffle(all.filter((e) => !this.left.includes(e)), this.rng);
      // Not the same one twice in a row across a reshuffle.
      if (fresh.length > 1 && fresh[0] === this.last) fresh.push(fresh.shift()!);
      this.left.push(...fresh);
    }
    const i = this.left.findIndex(can);
    const [e] = this.left.splice(i, 1);
    this.last = e;
    return e;
  }
}
