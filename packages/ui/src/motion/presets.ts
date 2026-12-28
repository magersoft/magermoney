/**
 * Motion presets for `motion-v`. See the motion section of
 * docs/design/direction.md — the rule is "settle, never bounce", so these are
 * eased transitions rather than springs, and nothing overshoots.
 *
 * Only `transform` and `opacity` are animated, and `transform` is written as a
 * full string: motion's `x`/`y`/`scale` shorthands are not hardware accelerated
 * and drop frames while the app is fetching rates.
 *
 * Reduced motion is answered here, by each preset, and not by
 * `<MotionConfig reduced-motion="user">`. motion-v's setting stops only the
 * shorthands (`x`, `y`, `scale`, `top`…) and lets a `transform` string animate
 * in full, so with it alone the quick-action sheet still rose 24px for someone
 * who had asked it not to. When the person asks for reduced motion, a preset
 * keeps its fade and holds its transform at rest in every state, leaving
 * included, and rows stop waiting for each other — gentler, not absent. For motion driven outside motion-v, use
 * `withMotionPreference()` below.
 */

/** Matches `--ease-out-quart` in tokens.css. Everything entering uses it. */
export const EASE_OUT_QUART = [0.25, 1, 0.5, 1] as const;

/**
 * One mark that goes over to what has just been chosen: the plate under a
 * segment. The new mark is drawn in its place and starts from where the old one
 * was seen, so nothing is measured while it moves; it needs `origin-left`.
 * Under reduced motion it is simply there.
 *
 * Not motion-v's `layout-id`: that matches a mark with the last one of the same
 * name on any screen, and keeps every one of them, with its whole screen, for
 * as long as the app is open (TASK-157).
 */
export function slideFrom(el: Element, from: DOMRect): void {
  const to = el.getBoundingClientRect();
  if (prefersReducedMotion() || !from.width || !to.width || !el.animate) return;
  el.animate(
    [
      {
        transform: `translateX(${from.left - to.left}px) scaleX(${from.width / to.width})`,
      },
      { transform: 'none' },
    ],
    { duration: 180, easing: `cubic-bezier(${EASE_OUT_QUART.join(', ')})` },
  );
}

/** Beyond this many items a stagger stops reading as sequence and starts reading as lag. */
const STAGGER_CAP = 8;
const STAGGER_STEP = 0.04;

/** How long the row `i` waits. Not at all under reduced motion: a sequence is motion too. */
const turn = (i: number, reduce: boolean) => (reduce ? 0 : Math.min(i, STAGGER_CAP) * STAGGER_STEP);

/**
 * Asked each time, not once at load: someone who turns the setting on after
 * opening the app gets still elements from the next one drawn.
 */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * A preset that follows the person's motion setting. `build(reduce)` describes
 * both versions and both are built once; the object handed out reads each field
 * from the one that applies at the moment it is read. Templates read a preset
 * while rendering (`v-bind="fadeUp"`, `sheetUp.initial`), so every element gets
 * the version in force when it is drawn and no screen has to ask. Read it where
 * you render: a copy taken once in `setup` keeps the version of that moment.
 */
function followingPreference<P extends object>(build: (reduce: boolean) => P): P {
  const full = build(false);
  const reduced = build(true);
  const preset = {} as P;
  for (const key of Object.keys(full) as (keyof P)[]) {
    Object.defineProperty(preset, key, {
      enumerable: true,
      get: () => (prefersReducedMotion() ? reduced : full)[key],
    });
  }
  return preset;
}

/**
 * Content arriving in place: a card, a section, a screen's body.
 * Rises 8px — far enough to register as arriving, short enough not to be watched.
 */
const fadeUpFor = (reduce: boolean) =>
  ({
    initial: { opacity: 0, transform: reduce ? 'translateY(0px)' : 'translateY(8px)' },
    animate: { opacity: 1, transform: 'translateY(0px)' },
    exit: { opacity: 0, transition: { duration: 0.15, ease: 'linear' } },
    transition: { duration: 0.24, ease: EASE_OUT_QUART },
  }) as const;
export const fadeUp = followingPreference(fadeUpFor);

/**
 * Something appearing over the page: a popover, a sheet, a toast.
 * Starts at 0.96 rather than 0 — nothing in the real world appears from nothing.
 * Anchored elements should also set `transform-origin` at their trigger.
 */
export const scaleIn = followingPreference(
  (reduce) =>
    ({
      initial: { opacity: 0, transform: reduce ? 'scale(1)' : 'scale(0.96)' },
      animate: { opacity: 1, transform: 'scale(1)' },
      exit: {
        opacity: 0,
        transform: reduce ? 'scale(1)' : 'scale(0.98)',
        transition: { duration: 0.15, ease: 'linear' },
      },
      transition: { duration: 0.18, ease: EASE_OUT_QUART },
    }) as const,
);

/**
 * A sheet coming up from the bottom edge. It travels further than `fadeUp`'s
 * 8px because it is a bigger object and it arrives from off-screen — but it
 * still settles rather than springs, and it leaves in 150ms, because going away
 * must never hold anyone up. Only `transform` and `opacity`, so the panel never
 * relayouts the form inside it while it moves.
 */
export const sheetUp = followingPreference(
  (reduce) =>
    ({
      initial: { opacity: 0, transform: reduce ? 'translateY(0px)' : 'translateY(24px)' },
      animate: { opacity: 1, transform: 'translateY(0px)' },
      exit: {
        opacity: 0,
        transform: reduce ? 'translateY(0px)' : 'translateY(24px)',
        transition: { duration: 0.15, ease: 'linear' },
      },
      transition: { duration: 0.24, ease: EASE_OUT_QUART },
    }) as const,
);

/**
 * Something appearing in place inside something that is already moving: a field
 * a form grows, a line that answers what was just typed. Opacity only — a
 * second movement inside a sliding sheet reads as the form jumping — at the
 * same 150ms linear the other presets fade with. Nothing in it moves, so it has
 * nothing to give up under reduced motion.
 */
export const fade = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: 0.15, ease: 'linear' },
} as const;

/**
 * Rows of a list entering together. Index `i` is the row's position.
 * The delay stops growing after `STAGGER_CAP` rows, so a 40-account list does
 * not end with a row arriving two seconds late.
 */
export const listStagger = (i: number) => {
  const reduce = prefersReducedMotion();
  const row = fadeUpFor(reduce);
  return { ...row, transition: { ...row.transition, delay: turn(i, reduce) } };
};

/** The shape every preset satisfies; `listStagger` returns one of these. */
export type MotionPreset =
  | typeof fadeUp
  | typeof scaleIn
  | typeof fade
  | typeof sheetUp
  | ReturnType<typeof listStagger>
  | ReturnType<typeof columnRise>;

/**
 * Swaps a preset for one short fade when the user asked for reduced motion.
 * The presets already hold still on their own; this is for motion outside
 * motion-v — a WAAPI call, a canvas, a bespoke transition — that wants the
 * plainest version rather than the preset's own timing.
 */
export function withMotionPreference<T extends MotionPreset>(preset: T): T | typeof reducedFade {
  return prefersReducedMotion() ? reducedFade : preset;
}

const reducedFade = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: 0.12, ease: 'linear' },
} as const;

/**
 * A chart's column settling onto the baseline it stands on: the chart's columns
 * rise one after another, January first, so the eye reads the year left to
 * right and sees which side of zero each month landed on. It starts at 60 % of
 * its height rather than at nothing — nothing in the real world appears from
 * nothing — and it is `transform`, so the column's own layout never moves. The
 * screen sets `transform-origin` on the baseline (bottom for a column above
 * zero, top for one below). Index `i` is the column's place; the delay stops
 * growing where a list's does.
 */
export const columnRise = (i: number) => {
  const reduce = prefersReducedMotion();
  return {
    initial: { opacity: 0, transform: reduce ? 'scaleY(1)' : 'scaleY(0.6)' },
    animate: { opacity: 1, transform: 'scaleY(1)' },
    exit: { opacity: 0, transition: { duration: 0.15, ease: 'linear' } },
    transition: {
      duration: 0.24,
      ease: EASE_OUT_QUART,
      delay: turn(i, reduce),
    },
  } as const;
};
