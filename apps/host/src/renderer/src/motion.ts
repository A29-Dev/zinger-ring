import { animate, stagger } from 'animejs';

// Named, reusable motion pieces. Phase 8 restyles these without touching game logic.
// Transforms and opacity only.

export function popIn(el: Element) {
  return animate(el, {
    scale: [0, 1],
    opacity: [0, 1],
    rotate: ['-12deg', '0deg'],
    duration: 550,
    ease: 'outBack(2)',
  });
}

export function idleBob(el: Element, delay = 0) {
  return animate(el, {
    translateY: [0, -10],
    duration: 1200,
    delay,
    ease: 'inOutSine',
    loop: true,
    alternate: true,
  });
}

export function titleSlam(el: Element) {
  return animate(el, { scale: [2.4, 1], opacity: [0, 1], duration: 700, ease: 'outElastic(1, .6)' });
}

export function slideInCards(els: Element[] | NodeListOf<Element>) {
  return animate(els, { translateY: [80, 0], opacity: [0, 1], delay: stagger(140), duration: 600, ease: 'outBack(1.4)' });
}

/** Vote bar grows from 0 to `share` (0..1) using scaleX. */
export function playVoteBar(el: Element, share: number, delay = 0) {
  return animate(el, { scaleX: [0, Math.max(share, 0.001)], duration: 1100, delay, ease: 'outExpo' });
}

/** The reveal stinger: author tags drop in, then the winner card pulses. */
export function playReveal(authorTags: Element[], winner: Element | null) {
  animate(authorTags, { translateY: [-40, 0], opacity: [0, 1], delay: stagger(200, { start: 900 }), duration: 500, ease: 'outBack(2)' });
  if (winner) animate(winner, { scale: [1, 1.06, 1], delay: 1700, duration: 700, ease: 'inOutQuad' });
}

export function rowsIn(els: Element[] | NodeListOf<Element>) {
  return animate(els, { translateX: [-120, 0], opacity: [0, 1], delay: stagger(90), duration: 500, ease: 'outCubic' });
}
