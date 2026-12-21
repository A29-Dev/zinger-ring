import { animate, stagger } from 'animejs';

// Named, reusable motion pieces. Transforms and opacity only.

export function popIn(el: Element) {
  return animate(el, { scale: [0, 1], opacity: [0, 1], rotate: ['-12deg', '0deg'], duration: 550, ease: 'outBack(2)' });
}

/** A Y2K window popping open: overshoot, a little tilt, settle. */
export function winPop(el: Element, delay = 0) {
  const tilt = (Math.random() - 0.5) * 6;
  return animate(el, { scale: [0.55, 1], opacity: [0, 1], rotate: [`${tilt}deg`, '0deg'], duration: 520, delay, ease: 'outBack(2.2)' });
}

export function winsCascade(els: Element[] | NodeListOf<Element>) {
  return animate(els, { scale: [0.6, 1], opacity: [0, 1], translateY: [40, 0], delay: stagger(110), duration: 520, ease: 'outBack(1.8)' });
}

export function idleBob(el: Element, delay = 0) {
  return animate(el, { translateY: [0, -10], duration: 1200, delay, ease: 'inOutSine', loop: true, alternate: true });
}

export function titleSlam(el: Element) {
  return animate(el, { scale: [2.4, 1], opacity: [0, 1], duration: 700, ease: 'outElastic(1, .6)' });
}

export function slideInCards(els: Element[] | NodeListOf<Element>) {
  return animate(els, { translateY: [80, 0], opacity: [0, 1], scale: [0.8, 1], delay: stagger(160), duration: 600, ease: 'outBack(1.6)' });
}

/** Vote bar grows from 0 to `share` (0..1) using scaleX. */
export function playVoteBar(el: Element, share: number, delay = 0) {
  return animate(el, { scaleX: [0, Math.max(share, 0.001)], duration: 1100, delay, ease: 'outExpo' });
}

/** The reveal: author tags drop in, then the winner card pulses. */
export function playReveal(authorTags: Element[], winner: Element | null) {
  animate(authorTags, { translateY: [-40, 0], opacity: [0, 1], delay: stagger(200, { start: 900 }), duration: 500, ease: 'outBack(2)' });
  if (winner) animate(winner, { scale: [1, 1.06, 1], delay: 1700, duration: 700, ease: 'inOutQuad' });
}

/** Glide the pixel cursor onto a target and click it. Calls onClick at the moment of the click. */
export function cursorClick(cursor: HTMLElement, target: Element, stage: Element, onClick: () => void, delay = 1500) {
  const s = stage.getBoundingClientRect();
  const t = target.getBoundingClientRect();
  const scale = s.width / 1920;
  const x = (t.left - s.left + t.width * 0.72) / scale;
  const y = (t.top - s.top + t.height * 0.3) / scale;
  animate(cursor, { opacity: [0, 1], duration: 200, delay });
  animate(cursor, { left: ['1700px', `${x}px`], top: ['1080px', `${y}px`], duration: 900, delay, ease: 'inOutCubic' }).then(() => {
    onClick();
    animate(cursor, { scale: [1, 0.8, 1], duration: 220, ease: 'outQuad' });
    animate(cursor, { opacity: 0, duration: 400, delay: 900 });
  });
}

export function rowsIn(els: Element[] | NodeListOf<Element>) {
  return animate(els, { translateX: [-120, 0], opacity: [0, 1], delay: stagger(90), duration: 500, ease: 'outCubic' });
}
