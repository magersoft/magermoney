import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';

/** Each test is a page load of its own: whether the app is still opening is kept by the module. */
async function load() {
  vi.resetModules();
  return import('../src/shared/layout/start-wait.js');
}
const root = document.documentElement;
const slowStart = () => {
  root.dataset.start = 'slow';
  document.dispatchEvent(new Event('slow-start'));
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  delete root.dataset.start;
  document.body.innerHTML = '';
});

describe('a wait', () => {
  it('of the first screen ends its patience with the clock of the start', async () => {
    const { useLate } = await load();
    const late = effectScope().run(useLate)!;
    vi.advanceTimersByTime(2000);
    expect(late.value).toBe(false);
    slowStart();
    expect(late.value).toBe(true);
  });

  it('that begins after the limit of the start is late at once', async () => {
    const { useLate } = await load();
    slowStart();
    expect(effectScope().run(useLate)!.value).toBe(true);
  });

  it('after the first screen has the whole limit to itself', async () => {
    const { endOpening, useLate, WAIT_LIMIT_MS } = await load();
    slowStart();
    endOpening();
    const late = effectScope().run(useLate)!;
    slowStart();
    vi.advanceTimersByTime(WAIT_LIMIT_MS - 1);
    expect(late.value).toBe(false);
    vi.advanceTimersByTime(1);
    expect(late.value).toBe(true);
  });

  it('says nothing once its scope is gone', async () => {
    const { useLate, WAIT_LIMIT_MS } = await load();
    const scope = effectScope();
    const late = scope.run(useLate)!;
    scope.stop();
    slowStart();
    vi.advanceTimersByTime(WAIT_LIMIT_MS);
    expect(late.value).toBe(false);
  });
});

describe('the styles', () => {
  it.each(['load', 'error'])('are waited for until their %s', async (event) => {
    const { stylesApplied } = await load();
    document.body.innerHTML = '<link rel="stylesheet" media="print">';
    const applied = vi.fn();
    void stylesApplied().then(applied);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(applied).not.toHaveBeenCalled();
    document.querySelector('link')!.dispatchEvent(new Event(event));
    await vi.advanceTimersByTimeAsync(0);
    expect(applied).toHaveBeenCalled();
  });

  it('that are on the screen already hold nothing back', async () => {
    const { stylesApplied } = await load();
    document.body.innerHTML = '<link rel="stylesheet" media="all">';
    await stylesApplied();
  });
});
