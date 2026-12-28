import { EventEmitter } from 'node:events';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import type { TestCase, TestResult } from '@playwright/test/reporter';
import { afterEach, expect, it, vi } from 'vitest';
import { BROWSER_DEATH, watchBrowser, watchContext } from '../e2e/support/browser-death';
import LocalReporter from '../e2e/support/reporter';

const page = () => Object.assign(new EventEmitter(), { url: () => 'http://x/#token=secret' });
const context = (...open: EventEmitter[]) =>
  Object.assign(new EventEmitter(), { pages: () => open });
afterEach(() => void vi.restoreAllMocks());

it('tells of a page whose process has died, by its number and nothing else', () => {
  const browser = new EventEmitter();
  const told: { type: string; description?: string }[] = [];
  watchBrowser(browser as unknown as Browser, told);
  const [own, other] = [context(), context()];
  const [first, second, third] = [page(), page(), page()];
  browser.emit('context', own);
  own.emit('page', first);
  browser.emit('context', other);
  other.emit('page', second);
  own.emit('page', third);
  expect(told).toEqual([]);
  second.emit('crash', second as unknown as Page);
  expect(told).toEqual([{ type: BROWSER_DEATH, description: 'page 2' }]);
});

it('stops with the test, for the browser outlives it', () => {
  const browser = new EventEmitter();
  const told: { type: string }[] = [];
  watchBrowser(browser as unknown as Browser, told)();
  expect(browser.listenerCount('context')).toBe(0);
});

it('watches the pages a context of its own has opened already', () => {
  const told: { type: string; description?: string }[] = [];
  const [open, late] = [page(), page()];
  const own = context(open);
  watchContext(own as unknown as BrowserContext, told);
  own.emit('page', late);
  open.emit('crash');
  late.emit('crash');
  expect(told.map(({ description }) => description)).toEqual(['page 1', 'page 2']);
});

const ended = (status: TestResult['status'], annotations: TestResult['annotations']) => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const reporter = new LocalReporter();
  reporter.onTestEnd(
    {
      parent: { project: () => ({ name: 'webkit' }) },
      location: { file: '/x/some.spec.ts', line: 3, column: 1 },
      expectedStatus: 'passed',
      title: 'some',
    } as unknown as TestCase,
    { status, annotations, steps: [], errors: [], retry: 0, startTime: new Date() } as never,
  );
  return log.mock.calls.flat();
};

it('writes the death into the log of a failed test and of one that got by without the page', () => {
  const death = [{ type: BROWSER_DEATH, description: 'page 2' }];
  for (const status of ['failed', 'timedOut', 'passed'] as const) {
    expect(ended(status, death)).toContain('  browser process died: page 2');
    vi.restoreAllMocks();
  }
  expect(ended('failed', []).join()).not.toContain('died');
});

it('reports only the lost file kind and replay counts on failure', () => {
  const type = 'balance-replay';
  const description = 'module, POSTs 2, keys 1, bodies 1';
  const annotations = [
    { type, description },
    { type, description: description + ' secret' },
    { type, description: 'https://x, POSTs 1, keys 1, bodies 1' },
  ];
  const output = ended('failed', annotations);
  expect(output).toContain('  balance replay: ' + description);
  expect(output.join()).not.toMatch(/secret|https/);
  vi.restoreAllMocks();
  expect(ended('passed', annotations).join()).not.toContain('balance replay');
});
