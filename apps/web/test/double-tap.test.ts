import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { doubleTapGuard } from '../src/shared/layout/double-tap';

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
