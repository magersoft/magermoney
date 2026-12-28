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

  it('has it too once a first screen that waits for nothing is on the page', async () => {
    const { settleOpening, useLate } = await load();
    settleOpening();
    slowStart();
    expect(effectScope().run(useLate)!.value).toBe(false);
  });

  it.each(['comes', 'is refused'])('is still of the opening until its part %s', async (end) => {
    const { opens, settleOpening, useLate } = await load();
    slowStart();
    let settle!: () => void;
    const part = opens(
      new Promise<void>((resolve, reject) => (settle = end === 'comes' ? resolve : reject)),
    ).catch(() => undefined);
    settleOpening();
    expect(effectScope().run(useLate)!.value).toBe(true);
    settle();
    await part;
    expect(effectScope().run(useLate)!.value).toBe(false);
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
