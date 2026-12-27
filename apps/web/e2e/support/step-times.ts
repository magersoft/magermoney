import { isAbsolute, join, relative } from 'node:path';
import type { TestStep } from '@playwright/test/reporter';

const e2eDir = join(import.meta.dirname, '..');
/** The kinds Playwright itself gives. A step's title holds what was typed, looked for or opened. */
const kinds = new Set(['expect', 'fixture', 'hook', 'pw:api', 'test.step', 'test.attach']);
/** These only hold other steps, so theirs are listed too. */
const holders = new Set(['fixture', 'hook', 'test.step']);

/** One press of a key is a step. In a row they are one line, or the slow one is lost among them. */
const QUICK = 100;
const quick = ({ duration }: TestStep) => duration >= 0 && duration < QUICK;

function place({ location }: TestStep) {
  if (!location) return '';
  const file = relative(e2eDir, location.file);
  return file.startsWith('..') || isAbsolute(file) ? '' : ` ${file}:${location.line}`;
}
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/**
 * Where the time of a failed test went. A trace would say more, but it keeps
 * tokens, addresses and the page itself, and the repository is public. So
 * nothing here but the clock, the kind of a step and its line in our own files.
 */
export function stepTimes(started: Date, steps: TestStep[], indent = '  '): string[] {
  const runs: TestStep[][] = [];
  const label = (step: TestStep) =>
    (kinds.has(step.category) ? step.category : 'other') + place(step);
  for (const step of steps) {
    const run = runs.at(-1);
    const joins =
      run &&
      quick(run[0]!) === quick(step) &&
      (quick(step) || (!holders.has(step.category) && label(run[0]!) === label(step)));
    if (joins) run.push(step);
    else runs.push([step]);
  }
  return runs.flatMap((run) => {
    const first = run[0]!;
    const last = run.at(-1)!;
    const at = first.startTime.getTime();
    // A step the timeout cut off has no duration of its own.
    const took =
      last.duration < 0
        ? 'never ended'
        : `took ${seconds(last.startTime.getTime() + last.duration - at)}`;
    const time = `${indent}at ${seconds(at - started.getTime())} ${took}`;
    if (quick(first)) return [`${time} ${run.length} quick`];
    const longest = Math.max(...run.map((step) => step.duration));
    const many = run.length > 1 ? ` (${run.length} steps, longest ${seconds(longest)})` : '';
    return [
      `${time} ${label(first)}${many}`,
      ...(holders.has(first.category) ? stepTimes(started, first.steps, `${indent}  `) : []),
    ];
  });
}
