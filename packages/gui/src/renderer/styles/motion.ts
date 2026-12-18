/**
 * The app's motion tokens for code (ADR 0089, slice 3): the numbers
 * `tokens.css` declares as `--dur-*`, `--ease-*` and `--loop-*`. A timer that
 * waits on a CSS transition, or a Web Animations call that plays beside one,
 * reads the duration the rule runs for from here. `motion.test.ts` keeps the
 * two equal.
 */

/** Durations in ms, by how much of the screen changes. */
export const DUR = {
  /** Press feedback, a colour flip under the pointer. */
  instant: 80,
  /** Hover, focus, toggles, chips; the exit of a `base` enter. */
  fast: 140,
  /** Menus, tooltips, popovers, a row entering. */
  base: 200,
  /** Dialogs, approval, rail cards, a tab switching. */
  slow: 300,
  /** A large move: a card sliding, a panel. */
  slower: 500,
  /** The connect and reconnect morph, the viewer docking. */
  morph: 800,
} as const;

/** Easing curves, as CSS timing functions. */
export const EASE = {
  /** Anything entering. */
  out: "cubic-bezier(0.16, 1, 0.3, 1)",
  /** Anything leaving. */
  in: "cubic-bezier(0.4, 0, 1, 1)",
  /** A change that stays on screen. */
  standard: "cubic-bezier(0.2, 0, 0, 1)",
  /** The morph. */
  signature: "cubic-bezier(0.2, 0.85, 0.2, 1)",
} as const;

/**
 * When a timer may remove, or reset, what a transition of `ms` moved: two
 * frames after it ends, so its last frame is drawn first. For an unmount
 * after an exit (`usePresence`'s `exitMs`) or a reset after a collapse.
 */
export const afterMotion = (ms: number): number => ms + 32;

/** The four loops' periods in ms. */
export const LOOP = {
  pulse: 1200,
  shimmer: 1600,
  breathe: 2800,
  /** A short wait the app cannot shorten: the room opening (ADR 0090). */
  wait: 1000,
} as const;
