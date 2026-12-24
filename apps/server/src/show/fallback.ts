/** Lines the MC falls back on when Claude is unavailable, slow or declines. Picked at random; {name} is filled in. */
const pick = <T>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];

const LINES = {
  promptWriting: [
    "Tonight you write the prompts. Five each. Whatever you type, one of your friends has to answer it, so choose violence.",
    'Phones out, writers! Five prompts each. Make them weird, make them nasty, make them about someone in this room.',
  ],
  roundIntro: [
    'Round {round}! Points are worth more now, so the stakes are higher and the jokes are, statistically, worse.',
    'Round {round}. Fresh prompts, fresh shame. Phones out.',
    "Here comes round {round}. Somebody in this room is about to peak, and it isn't me.",
  ],
  bonus: [
    "Bonus round! It's called Backwards. I give you the answer, you write the question. Simple. Unless you're stupid.",
    'Time for Backwards: the answer is on your phone, now tell me what the question was. Make it filthy, make it clever, ideally both.',
  ],
  final: [
    "It's the final! One prompt, everybody answers, three votes each, never on yourself. Huge points. Anyone can still win, yes, even you.",
    'Final round. Big points, no mercy. Three votes each, spread the love or ruin a friendship.',
  ],
  sweep: ['{name} took every single vote. Total domination. Disgusting. I love it.', 'A clean sweep for {name}! The rest of you should be embarrassed.'],
  flop: ['Not one vote. Not one! {name}, that answer is now legally a crime scene.', '{name}, zero votes. The silence is deafening.'],
  safety: ["{name} ran out of time and got a safety answer. That's the comedy equivalent of a participation trophy."],
  tie: ['A dead heat! Nobody wins, everybody loses, which is very on brand.'],
  win: ['{name} takes it! Clearly the funnier human, at least for the next ninety seconds.', 'And {name} wins that one. The crowd has spoken, and the crowd has questionable taste.'],
  scores: ["Let's check the scoreboard and see who should be worried.", 'Scores! Look upon them and despair.'],
  finale: ['{name} wins Zinger Ring! Bow down, peasants. That was disgraceful, and I mean that as a compliment.'],
  verdict: [
    'Guilty! {name}, you are sentenced to read that answer out loud at every wedding you attend.',
    'The court finds {name} guilty of crimes against comedy. Take them away, and take the answer with them.',
  ],
  hotSeatReact: ['{name}, I have no idea what that means and I am choosing to respect it.', 'Wow. Okay. {name} said that out loud. Moving on before HR hears.'],
} as const;

export function fallback(kind: keyof typeof LINES, vars: Record<string, string | number> = {}): string {
  return pick(LINES[kind]).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}

export const FALLBACK_HOT_SEATS = [
  { kind: 'word' as const, spoken: '{name}! Give me one word that describes your search history.', onScreen: 'One word for your search history' },
  { kind: 'word' as const, spoken: '{name}, you are on the spot. One word for how this game is going for you.', onScreen: 'One word: how is this game going for you?' },
  { kind: 'opinion' as const, spoken: '{name}, honest opinion: what do you think about people who clap when the plane lands?', onScreen: 'People who clap when the plane lands: thoughts?' },
];
