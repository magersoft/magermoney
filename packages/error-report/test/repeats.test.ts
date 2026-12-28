import { expect, it } from 'vitest';
import { createRepeats } from '../src/index.js';

const HOUR = 3_600_000;

function device() {
  let kept: string | null = null;
  return { read: () => kept, write: (next: string) => void (kept = next), kept: () => kept };
}

it('lets one of a hundred equal failures through, over reloads too', () => {
  const memory = device();
  let through = 0;
  for (let page = 0; page < 10; page++) {
    const repeats = createRepeats({ hold: HOUR, most: 20, memory, now: () => 1000 + page });
    for (let i = 0; i < 10; i++) if (repeats('same')) through++;
  }
  expect(through).toBe(1);
});

it('lets it through again once the time is over', () => {
  let now = 0;
  const repeats = createRepeats({ hold: HOUR, most: 20, now: () => now });
  expect(repeats('same')).toBe(true);
  now = HOUR - 1;
  expect(repeats('same')).toBe(false);
  now = HOUR;
  expect(repeats('same')).toBe(true);
});

it('lets through no more than so many different ones', () => {
  const repeats = createRepeats({ hold: HOUR, most: 3, now: () => 0 });
  const through = [...Array(50).keys()].filter((i) => repeats(`failure ${i}`));
  expect(through).toHaveLength(3);
});

it('keeps marks, not what failed', () => {
  const memory = device();
  createRepeats({ hold: HOUR, most: 20, memory, now: () => 5 })('web TypeError assets/PlanPage.js');
  expect(memory.kept()).toMatch(/^\{"[0-9a-z]+":5\}$/);
});

it('works on where the device keeps nothing or something else', () => {
  const broken = {
    read: () => {
      throw new Error('denied');
    },
    write: () => {
      throw new Error('denied');
    },
  };
  const repeats = createRepeats({ hold: HOUR, most: 20, memory: broken, now: () => 0 });
  expect([repeats('a'), repeats('a'), repeats('b')]).toEqual([true, false, true]);
  for (const kept of ['not json', '[]', 'null', '{"a":"b"}', '7']) {
    const other = createRepeats({
      hold: HOUR,
      most: 20,
      memory: { read: () => kept, write: () => undefined },
      now: () => 0,
    });
    expect(other('a')).toBe(true);
  }
});
