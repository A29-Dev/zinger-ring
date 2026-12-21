import { animate } from 'animejs';

// Named, reusable motion pieces. Phase 8 restyles these without touching game logic.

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
