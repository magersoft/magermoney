import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import { DOUBLE_TAP_MS, doubleTapGuard, usePressBegan } from '../src/shared/layout/double-tap';

let now = 0;
beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

/** Taps as «what and when»; the ones that got through. */
function through(taps: [string, number, number?][], only?: string): string[] {
  let aim = '';
  const guard = doubleTapGuard(() => aim, only);
  return taps.flatMap(([what, after, detail = 1]) => {
    aim = what;
    now += after;
    const event = new MouseEvent('click', { cancelable: true, detail });
    guard(event);
    return event.defaultPrevented ? [] : [what];
  });
}

it('lets go a tap on what has come under the finger, and the third one of them', () => {
  expect(
    through([
      ['a', 0],
      ['b', 150],
      ['b', 150],
      ['b', 400],
    ]),
  ).toEqual(['a', 'b']);
  expect(
    through([
      ['a', 0],
      ['a', 150],
      ['b', 400],
    ]),
  ).toEqual(['a', 'a', 'b']);
});

/** A tap that waited `late` ms for its handler while the page was busy. */
function tapped(guard: (event: MouseEvent) => void, at: number, late: number): boolean {
  now = at + late;
  const event = new MouseEvent('click', { cancelable: true, detail: 1 });
  Object.defineProperty(event, 'timeStamp', { value: at });
  guard(event);
  return !event.defaultPrevented;
}

describe('on a page too busy to answer at once', () => {
  const guarding = () => {
    let taps = 0;
    return doubleTapGuard(() => (taps++ === 0 ? 'a' : 'b'));
  };

  it('two quick taps are one gesture though the second was heard late', () => {
    const guard = guarding();
    expect(tapped(guard, 1000, 0)).toBe(true);
    expect(tapped(guard, 1300, 100)).toBe(false);
  });

  it('a tap that comes just after the first was heard is on what nobody has seen yet', () => {
    const guard = guarding();
    expect(tapped(guard, 1000, 200)).toBe(true);
    expect(tapped(guard, 1400, 0)).toBe(false);
  });

  it('one that is later by both is meant', () => {
    const guard = guarding();
    expect(tapped(guard, 1000, 100)).toBe(true);
    expect(tapped(guard, 1450, 100)).toBe(true);
  });
});

describe('what is not one gesture', () => {
  const tapAt = (guard: (event: MouseEvent) => void, x: number, press = true) => {
    if (press) window.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: 20 }));
    const event = new MouseEvent('click', { cancelable: true, detail: 1, clientX: x, clientY: 20 });
    guard(event);
    return !event.defaultPrevented;
  };
  let scope = effectScope();
  let aim = '';
  const guarding = () => {
    scope = effectScope();
    return scope.run(() => doubleTapGuard(() => aim))!;
  };
  afterEach(() => scope.stop());
  /** Taps the place of the first one again, on what has come there since. */
  const second = (guard: (event: MouseEvent) => void, x = 300) => {
    now += 100;
    aim = 'b';
    return tapAt(guard, x);
  };
  const first = (guard: (event: MouseEvent) => void) => {
    aim = 'a';
    expect(tapAt(guard, 300)).toBe(true);
  };

  it('is one in the same place, a finger’s width counted', () => {
    const guard = guarding();
    first(guard);
    expect(second(guard, 320)).toBe(false);
    // And the third one of them.
    expect(second(guard, 310)).toBe(false);
  });

  const here = { clientX: 300, clientY: 20 };
  const point = (kind: string, after: number) => {
    now += after;
    window.dispatchEvent(new PointerEvent(kind, here));
  };
  /** A whole tap as the browser tells of it, `held` ms long. Whether it got through. */
  const tap = (guard: (event: MouseEvent) => void, after: number, held: number, on = 'b') => {
    aim = on;
    point('pointerdown', after);
    point('pointerup', held);
    const event = new MouseEvent('click', { cancelable: true, detail: 1, ...here });
    window.dispatchEvent(event);
    guard(event);
    return !event.defaultPrevented;
  };

  it('is not one with the click of a slow tap, however soon the finger was down', () => {
    const guard = guarding();
    first(guard);
    expect(tap(guard, 230, 180)).toBe(true);
  });

  it('does not grow with taps that each come later than a double one', () => {
    const guard = guarding();
    first(guard);
    /* Each one is on a new screen again. */
    const taps = [...'bcdefg'].map((on) => tap(guard, 210, 185, on));
    expect(taps).toEqual([true, true, true, true, true, true]);
  });

  it('does not go on through a touch that has become a scroll', () => {
    const guard = guarding();
    first(guard);
    point('pointerdown', 250);
    point('pointercancel', 30);
    expect(tap(guard, 180, 40)).toBe(true);
  });

  it('goes on through a tap whose button went away under it, which has no click', () => {
    const guard = guarding();
    first(guard);
    point('pointerdown', 280);
    point('pointerup', 20);
    now += 200;
    expect(second(guard)).toBe(false);
    // Pressed on purpose it answers.
    now += 300;
    expect(second(guard)).toBe(true);
  });

  it('is counted from the release of such a tap, as from a click', () => {
    const guard = guarding();
    first(guard);
    point('pointerdown', 100);
    point('pointerup', 300);
    now += 200;
    expect(second(guard)).toBe(false);
    /* And no further than from there. */
    first(guard);
    point('pointerdown', 100);
    point('pointerup', 100);
    expect(tap(guard, 300, 60)).toBe(true);
  });

  it('is not one with a tap that came later and had no click either', () => {
    const guard = guarding();
    first(guard);
    point('pointerdown', 400);
    point('pointerup', 20);
    expect(second(guard)).toBe(true);
  });

  it('is not one in two places', () => {
    const guard = guarding();
    first(guard);
    expect(second(guard, 214)).toBe(true);
  });

  it('is not one with a tap elsewhere on the page in between', () => {
    const guard = guarding();
    first(guard);
    now += 100;
    window.dispatchEvent(new PointerEvent('pointerdown', { clientX: 300, clientY: 400 }));
    expect(second(guard)).toBe(true);
  });

  it('is not one with a key in between', () => {
    const guard = guarding();
    first(guard);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '7' }));
    expect(second(guard)).toBe(true);
    /* Nor with one that came after a tap without a click. */
    now += DOUBLE_TAP_MS;
    first(guard);
    point('pointerdown', 50);
    point('pointerup', 50);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '7' }));
    expect(second(guard)).toBe(true);
  });
});

it('goes one way where only one aim is protected', () => {
  expect(
    through(
      [
        ['written', 0],
        ['quick', 150],
      ],
      'quick',
    ),
  ).toEqual(['written']);
  expect(
    through(
      [
        ['quick', 0],
        ['written', 150],
      ],
      'quick',
    ),
  ).toEqual(['quick', 'written']);
});

it('leaves the keyboard alone', () => {
  expect(
    through(
      [
        ['written', 0],
        ['quick', 50, 0],
      ],
      'quick',
    ),
  ).toEqual(['written', 'quick']);
});

describe('when the press in hand began', () => {
  let scope = effectScope();
  afterEach(() => scope.stop());
  function watching(on = ref(true)) {
    scope = effectScope();
    return scope.run(() => usePressBegan(() => on.value))!;
  }
  /** A finger comes down `after` ms later; the page may get to it much later than that. */
  const down = (after: number, x = 10, y = 10) => {
    now += after;
    window.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y }));
  };

  it('is the first tap of a series in one place', () => {
    const began = watching();
    down(0);
    const first = now;
    for (let i = 0; i < 20; i++) down(DOUBLE_TAP_MS - 1, 10 + (i % 3) * 10);
    expect(began()).toBe(first);
    down(DOUBLE_TAP_MS);
    expect(began()).toBe(now);
  });

  it('is the tap itself in another place', () => {
    const began = watching();
    down(0);
    down(100, 100);
    expect(began()).toBe(now);
  });

  it('is now for a key, and for a press with no finger behind it', () => {
    const began = watching();
    down(0);
    down(100);
    now += 50;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(began()).toBe(now);
    down(50);
    now += 5000;
    expect(began()).toBe(now);
  });

  it('is told by when the finger came down, however late the page gets to it', () => {
    const began = watching();
    down(0);
    const first = now;
    const late = new PointerEvent('pointerdown', { clientX: 10, clientY: 10 });
    Object.defineProperty(late, 'timeStamp', { value: first + 100 });
    now += 900;
    window.dispatchEvent(late);
    expect(began()).toBe(first);
  });

  it('is watched only while it is asked for', async () => {
    const on = ref(false);
    const began = watching(on);
    down(0);
    now += 100;
    expect(began()).toBe(now);
    on.value = true;
    await nextTick();
    down(0);
    const first = now;
    now += 100;
    expect(began()).toBe(first);
    scope.stop();
    down(500);
    now += 1;
    expect(began()).not.toBe(now - 1);
  });
});
