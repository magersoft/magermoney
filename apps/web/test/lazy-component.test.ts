import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, type Component } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { retryingImport, useLazyComponent } from '../src/shared/layout/lazy-component.js';

const Form = defineComponent({ setup: () => () => h('form') });
const gone = () => new Error('Failed to fetch dynamically imported module');

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useLazyComponent', () => {
  it('fetches nothing until it is asked to', () => {
    const loader = vi.fn(() => Promise.resolve<Component>(Form));
    const lazy = useLazyComponent(loader);
    expect(loader).not.toHaveBeenCalled();
    expect(lazy.state.value).toBe('idle');
  });

  it('hands over the component once it arrives, and fetches it once', async () => {
    const loader = vi.fn(() => Promise.resolve<Component>(Form));
    const lazy = useLazyComponent(loader);
    lazy.load();
    lazy.load();
    await flushPromises();
    lazy.load();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(lazy.state.value).toBe('ready');
    expect(lazy.component.value).toBe(Form);
  });

  /** `defineAsyncComponent` keeps its failure until remounted; asking again has to mean fetching again. */
  it('fetches again when asked after a failure', async () => {
    const loader = vi
      .fn<() => Promise<Component>>()
      .mockRejectedValueOnce(gone())
      .mockResolvedValueOnce(Form);
    const lazy = useLazyComponent(loader);
    lazy.load();
    await flushPromises();
    expect(lazy.state.value).toBe('failed');
    expect(lazy.component.value).toBeUndefined();

    lazy.load();
    expect(lazy.state.value).toBe('loading');
    await flushPromises();
    expect(loader).toHaveBeenCalledTimes(2);
    expect(lazy.state.value).toBe('ready');
  });

  /** A chunk already in the HTTP cache must not flash a skeleton on its way in. */
  it('calls a fetch slow only once it has taken longer than the delay', async () => {
    vi.useFakeTimers();
    let arrive: (c: Component) => void = () => undefined;
    const lazy = useLazyComponent(() => new Promise<Component>((r) => (arrive = r)), {
      delay: 200,
    });
    lazy.load();
    expect(lazy.slow.value).toBe(false);
    vi.advanceTimersByTime(199);
    expect(lazy.slow.value).toBe(false);
    vi.advanceTimersByTime(1);
    expect(lazy.slow.value).toBe(true);
    arrive(Form);
    await flushPromises();
    expect(lazy.slow.value).toBe(false);
  });

  it('keeps quiet about a chunk a deploy took away, and reports anything else', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const chunk = useLazyComponent(() => Promise.reject(gone()));
    chunk.load();
    await flushPromises();
    expect(error).not.toHaveBeenCalled();

    const bug = new TypeError('undefined is not a function');
    const broken = useLazyComponent(() => Promise.reject(bug));
    broken.load();
    await flushPromises();
    expect(broken.state.value).toBe('failed');
    expect(error).toHaveBeenCalledWith(bug);
  });
});

/**
 * A browser keeps a failed module in its module map: calling `import()` with
 * the same URL again rejects at once, without going to the network (seen in
 * Chromium). A retry has to ask for a different URL.
 */
describe('retryingImport', () => {
  const URL_GONE = 'https://app.example/assets/income-abc123.js';
  const chunkGone = (url: string) =>
    new TypeError(`Failed to fetch dynamically imported module: ${url}`);

  it('imports the usual way while nothing has failed', async () => {
    const importer = vi.fn(() => Promise.resolve({ a: 1 }));
    const byUrl = vi.fn();
    const load = retryingImport(importer, 'a', byUrl);
    await expect(load()).resolves.toEqual({ a: 1 });
    expect(byUrl).not.toHaveBeenCalled();
  });

  it('after a failure, asks for the same chunk under a fresh address', async () => {
    const importer = vi.fn((): Promise<{ a: string }> => Promise.reject(chunkGone(URL_GONE)));
    const byUrl = vi.fn((url: string) => Promise.resolve({ a: url }));
    const load = retryingImport(importer, 'a', byUrl);
    await expect(load()).rejects.toThrow(URL_GONE);

    const first = new URL((await load()).a);
    const second = new URL((await load()).a);
    expect(importer).toHaveBeenCalledTimes(1);
    expect(first.pathname).toBe('/assets/income-abc123.js');
    expect(first.searchParams.get('t')).toBeTruthy();
    expect(second.href).not.toBe(first.href);
  });

  /** A built chunk that several parts import from gives its module under a short name of its own. */
  it('finds the module inside a chunk whose exports the build renamed', async () => {
    const module = { a: 1 };
    const importer = () => Promise.reject<typeof module>(chunkGone(URL_GONE));
    const load = retryingImport(importer, 'a', () => Promise.resolve({ h: () => 0, i: module }));
    await expect(load()).rejects.toThrow();
    await expect(load()).resolves.toBe(module);

    const other = retryingImport(importer, 'a', () => Promise.resolve({ h: null }));
    await expect(other()).rejects.toThrow();
    await expect(other()).rejects.toThrow(URL_GONE);
  });

  /** Safari names no URL; the plain import is all there is left to try. */
  it('falls back to the plain import when the error names no address', async () => {
    const importer = vi
      .fn<() => Promise<{ a: number }>>()
      .mockRejectedValueOnce(new TypeError('Importing a module script failed.'))
      .mockResolvedValueOnce({ a: 1 });
    const byUrl = vi.fn();
    const load = retryingImport(importer, 'a', byUrl);
    await expect(load()).rejects.toThrow();
    await expect(load()).resolves.toEqual({ a: 1 });
    expect(byUrl).not.toHaveBeenCalled();
  });
});

it('allows a new request after ten seconds and ignores a late obsolete rejection', async () => {
  vi.useFakeTimers();
  let fail!: () => void;
  const loader = vi
    .fn<() => Promise<Component>>()
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = () => reject(gone());
        }),
    )
    .mockResolvedValue(Form);
  const part = useLazyComponent(loader);
  part.load();
  vi.advanceTimersByTime(9999);
  expect(part.state.value).toBe('loading');
  vi.advanceTimersByTime(1);
  expect(part.state.value).toBe('late');
  part.load();
  await flushPromises();
  fail();
  await flushPromises();
  expect(loader).toHaveBeenCalledTimes(2);
  expect(part.state.value).toBe('ready');
  expect(part.component.value).toBe(Form);
});

it('uses the built file on reopening a silent sheet even if the browser reports no URL', async () => {
  const meta = document.createElement('meta');
  meta.name = 'sheet-InflowSheet';
  meta.content = '/assets/inflow-abc.js';
  document.head.append(meta);
  try {
    const importer = vi.fn(() => new Promise<{ InflowSheet: Component }>(() => {}));
    const byUrl = vi.fn(async () => ({ _: { __name: 'InflowSheet' } }));
    const load = retryingImport(importer, 'InflowSheet', byUrl);
    void load();
    const again = load();
    expect(byUrl).toHaveBeenCalledWith(expect.stringMatching(/\/assets\/inflow-abc\.js\?t=/));
    expect((await again).InflowSheet).toEqual({ __name: 'InflowSheet' });
  } finally {
    meta.remove();
  }
});
