import { join } from 'node:path';
import type { TestStep } from '@playwright/test/reporter';
import { expect, it } from 'vitest';
import { stepTimes } from '../e2e/support/step-times';

const e2e = join(import.meta.dirname, '../e2e');
const started = new Date('2027-01-01T00:00:00Z');
type Made = Partial<Omit<TestStep, 'location'>> & { at: number; line?: number; file?: string };
const step = ({ at, line, file = join(e2e, 'lock.spec.ts'), ...rest }: Made) =>
  ({
    title: 'Fill "135790" locator(\'text=€ 734,29\')',
    category: 'pw:api',
    duration: 10,
    startTime: new Date(started.getTime() + at),
    steps: [],
    ...(line && { location: { file, line, column: 1 } }),
    ...rest,
  }) as unknown as TestStep;

it('says when each step began, how long it took and where it stands', () => {
  expect(
    stepTimes(started, [
      step({ at: 0, category: 'hook', title: 'Before Hooks', duration: 900 }),
      step({ at: 1200, line: 58, duration: 21_340 }),
      step({ at: 22_600, line: 62, category: 'expect', duration: 5003 }),
    ]),
  ).toEqual([
    '  at 0.0s took 0.9s hook',
    '  at 1.2s took 21.3s pw:api lock.spec.ts:58',
    '  at 22.6s took 5.0s expect lock.spec.ts:62',
  ]);
});

it('puts repeated and quick steps together, so the slow one is seen', () => {
  expect(
    stepTimes(started, [
      step({ at: 0, line: 22, duration: 100 }),
      step({ at: 200, line: 22, duration: 1800 }),
      step({ at: 2000, line: 22, duration: 100 }),
      step({ at: 2100, line: 23, duration: 100 }),
      step({ at: 2200, line: 22, duration: 99 }),
      step({ at: 2300, line: 23, duration: 20 }),
      step({ at: 2400, category: 'fixture', duration: 0, steps: [step({ at: 2400 })] }),
    ]),
  ).toEqual([
    '  at 0.0s took 2.1s pw:api lock.spec.ts:22 (3 steps, longest 1.8s)',
    '  at 2.1s took 0.1s pw:api lock.spec.ts:23',
    '  at 2.2s took 0.2s 3 quick',
  ]);
});

it('opens what only holds other steps, and tells a step that never ended', () => {
  expect(
    stepTimes(started, [
      step({
        at: 0,
        category: 'hook',
        duration: 700,
        steps: [step({ at: 100, category: 'fixture', duration: 600 })],
      }),
      step({ at: 800, line: 9, duration: -1 }),
    ]),
  ).toEqual([
    '  at 0.0s took 0.7s hook',
    '    at 0.1s took 0.6s fixture',
    '  at 0.8s never ended pw:api lock.spec.ts:9',
  ]);
});

it('prints no text, address or name of a step, whatever it is about', () => {
  const lines = stepTimes(started, [
    step({ at: 0, line: 3, duration: 100 }),
    step({ at: 5, category: 'test.step', title: 'Anna pays 734.29', line: 4, duration: 100 }),
    step({ at: 9, category: 'Bearer secret', line: 5, duration: 100 }),
    step({ at: 9, line: 6, duration: 100, file: '/home/anna/elsewhere/secret.ts' }),
  ]).join('\n');
  expect(lines).toBe(
    [
      '  at 0.0s took 0.1s pw:api lock.spec.ts:3',
      '  at 0.0s took 0.1s test.step lock.spec.ts:4',
      '  at 0.0s took 0.1s other lock.spec.ts:5',
      '  at 0.0s took 0.1s pw:api',
    ].join('\n'),
  );
});
