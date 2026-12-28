import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import page from '../index.html?raw';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { WAIT_LIMIT_MS } from '../src/shared/layout/start-wait';

/** The page as it is before any file of the app has come (TASK-154, ADR 0029). */
const script = /<script>([\s\S]*?)<\/script>/.exec(page)![1]!;
const body = /<body>([\s\S]*)<script/.exec(page)![1]!;
const root = document.documentElement;
let clock = 0;
const pass = (ms: number) => {
  // Small steps, as the timers of an open page go.
  for (let left = ms; left > 0; left -= 100) {
    clock += Math.min(left, 100);
    vi.advanceTimersByTime(Math.min(left, 100));
  }
};
const told = vi.fn();
/** The files named here are only names. */
Object.assign((window as unknown as { happyDOM: { settings: object } }).happyDOM.settings, {
  disableJavaScriptFileLoading: true,
  handleDisabledFileLoadingAsSuccess: true,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  delete root.dataset.start;
  delete root.dataset.theme;
  root.lang = 'ru';
  told.mockClear();
  document.addEventListener('slow-start', told);
});
afterEach(() => {
  document.removeEventListener('slow-start', told);
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});
const run = () => new Function(script)();

describe('the clock of a start', () => {
  it('speaks at the limit, once, and not before', () => {
    run();
    pass(WAIT_LIMIT_MS - 100);
    expect(root.dataset.start).toBeUndefined();
    pass(100);
    expect(root.dataset.start).toBe('slow');
    pass(60_000);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('counts from the opening, not from its own first line', () => {
    clock = 7000;
    run();
    pass(3000);
    expect(root.dataset.start).toBe('slow');
  });

  it('does not take the time a page slept for waiting', () => {
    run();
    pass(1000);
    clock += 600_000;
    pass(5000);
    expect(root.dataset.start).toBeUndefined();
    pass(1500);
    expect(root.dataset.start).toBe('slow');
  });
});

describe('the page before the app', () => {
  it('takes the language and the theme the device remembers', () => {
    localStorage.setItem('locale', 'en');
    localStorage.setItem('theme', 'dark');
    run();
    expect([root.lang, root.dataset.theme]).toEqual(['en', 'dark']);
  });

  it('keeps its clock when the device refuses storage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new DOMException('Denied', 'SecurityError');
      },
    });
    run();
    vi.unstubAllGlobals();
    pass(WAIT_LIMIT_MS);
    expect(root.dataset.start).toBe('slow');
  });

  it.each([
    ['ru', ru, 'Приложение'],
    ['en', en, 'The app'],
  ])('keeps its words in %s to itself until they are needed', (lang, texts, start) => {
    localStorage.setItem('locale', lang);
    document.body.innerHTML = body;
    run();
    pass(WAIT_LIMIT_MS - 100);
    expect(document.querySelector('h1, button, [role="alert"]')).toBeNull();
    pass(100);
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    expect(document.querySelector('[role="alert"] h1')!.textContent).toContain(start);
    // The same words as the app has for the same button.
    expect(document.querySelector('#slow-start button')!.textContent).toBe(texts.route.reload);
    document.body.innerHTML = '';
  });

  it('waits for the rest of a page that is itself still arriving', () => {
    const state = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    run();
    pass(WAIT_LIMIT_MS + 3000);
    expect(root.dataset.start).toBeUndefined();
    document.body.innerHTML = body;
    pass(500);
    expect(document.querySelector('h1')).not.toBeNull();
    state.mockRestore();
    document.body.innerHTML = '';
  });

  it('says at once that its first script was refused, and only that', () => {
    document.body.innerHTML = body;
    run();
    const other = document.createElement('script');
    other.src = '/other.js';
    const entry = Object.assign(document.createElement('script'), { type: 'module', src: '/a.js' });
    document.body.append(other, entry);
    other.dispatchEvent(new Event('error'));
    expect(document.querySelector('h1')).toBeNull();
    entry.dispatchEvent(new Event('error'));
    expect(document.querySelector('[role="alert"] h1')!.textContent).toBe(
      'Приложение не открылось',
    );
    pass(WAIT_LIMIT_MS);
    expect(document.querySelectorAll('h1, #slow-start button')).toHaveLength(2);
    expect(document.querySelector('h1')!.textContent).toBe('Приложение не открылось');
    document.body.innerHTML = '';
  });

  it('says nothing over an app that is already there', () => {
    run();
    pass(WAIT_LIMIT_MS);
    expect(document.body.innerHTML).toBe('');
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('is drawn in the colours of the design system', () => {
    const tokens = readFileSync(
      resolve(__dirname, '../../../packages/ui/src/styles/tokens.css'),
      'utf8',
    );
    const token = (name: string) => new RegExp(`--mm-${name}: ([^;]+);`).exec(tokens)![1]!;
    const drawn = (name: string) =>
      [...page.matchAll(new RegExp(`--start-${name}: ([^;]+);`, 'g'))].map(([, value]) => value);
    for (const [name, of] of [
      ['paper', 'bg'],
      ['ink', 'ink'],
      ['ring', 'accent'],
    ] as const)
      expect(drawn(name)).toEqual([token(`light-${of}`), token(`dark-${of}`), token(`dark-${of}`)]);
    expect(page).toContain(`background: ${token('light-accent-fill')};`);
    expect(token('dark-accent-fill')).toBe(token('light-accent-fill'));
  });

  it('needs no code or style that a strict policy could not name by its hash', () => {
    expect(page).not.toMatch(/\s(on\w+|style)=/);
  });
});

describe('a new page', () => {
  const reload = vi.fn();
  const answer = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  const asked = () => answer.mock.calls.map(([url]) => new URL(url, location.href).pathname);
  const file = (name: string) => `${location.origin}/assets/${name}`;
  const came: { name: string; decodedBodySize: number }[] = [];
  const held = (controller: object | null) =>
    vi.stubGlobal('navigator', { serviceWorker: { controller } });
  const unanswered = (_: string, { signal }: RequestInit) =>
    new Promise<Response>((_, reject) =>
      // WebKit's own words for it.
      signal!.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))),
    );
  /** The signal's own clock is the browser's, so it is told to run out. */
  let runOut: () => void;

  beforeEach(() => {
    vi.useRealTimers();
    reload.mockClear();
    answer.mockReset().mockImplementation(async () => new Response('here'));
    came.length = 0;
    held(null);
    vi.stubGlobal('fetch', answer);
    vi.stubGlobal('stop', vi.fn());
    vi.spyOn(window.location, 'reload').mockImplementation(reload);
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(came as never);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const end = new AbortController();
      runOut = () => end.abort(new DOMException('Late', 'TimeoutError'));
      return end.signal;
    });
    document.body.innerHTML = body;
    run();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });
  const turns = () => new Promise((resolve) => setTimeout(resolve, 20));

  it('asks past the cache for what did not come, and for nothing that did', async () => {
    for (const name of ['here.js', 'broken.js', 'lost.js']) {
      const link = document.createElement('link');
      Object.assign(link, { rel: 'modulepreload', href: file(name) });
      document.body.append(link);
    }
    came.push(
      { name: file('here.js'), decodedBodySize: 10 },
      { name: file('broken.js'), decodedBodySize: 0 },
      { name: file('deep.js'), decodedBodySize: 0 },
      { name: 'https://elsewhere.test/assets/x.js', decodedBodySize: 0 },
    );
    void window.reloadApp();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(asked().sort()).toEqual(
      [location.pathname, '/assets/broken.js', '/assets/deep.js', '/assets/lost.js'].sort(),
    );
    for (const [, init] of answer.mock.calls) expect(init.cache).toBe('reload');
    expect(window.stop).not.toHaveBeenCalled();
  });

  it.each([
    ['there is no network', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server is down', async () => new Response('', { status: 503 })],
  ])('is not gone to when %s', async (_, no) => {
    answer.mockImplementation(no);
    expect(await window.reloadApp()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(window.stop).not.toHaveBeenCalled();
    // It may be tried again.
    answer.mockImplementation(async () => new Response('here'));
    void window.reloadApp();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it('is on the device under a worker, so no server is asked for it', async () => {
    held({});
    answer.mockRejectedValue(new TypeError('Failed to fetch'));
    void window.reloadApp();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(asked()).not.toContain(location.pathname);
  });

  it('frees the connections once when nothing answers, and then gives up', async () => {
    answer.mockImplementation(unanswered);
    const there = window.reloadApp();
    await turns();
    runOut();
    await turns();
    expect(window.stop).toHaveBeenCalledOnce();
    runOut();
    expect(await there).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(window.stop).toHaveBeenCalledOnce();
  });

  it('is gone to without a file that stays silent', async () => {
    came.push({ name: file('lost.js'), decodedBodySize: 0 });
    answer.mockImplementation((url, init) =>
      url.includes('lost') ? unanswered(url, init) : Promise.resolve(new Response('here')),
    );
    void window.reloadApp();
    await turns();
    expect(reload).not.toHaveBeenCalled();
    runOut();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(window.stop).not.toHaveBeenCalled();
  });

  it('is not gone to once what was waited for is here', async () => {
    expect(await window.reloadApp(() => false)).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  it('is asked for by one press of the page’s button at a time, which tells how it ended', async () => {
    document.body.append(
      Object.assign(document.createElement('script'), { type: 'module', src: '/a.js' }),
    );
    document.querySelector('script')!.dispatchEvent(new Event('error'));
    answer.mockImplementation(unanswered);
    const button = document.querySelector<HTMLButtonElement>('#slow-start button')!;
    button.click();
    button.click();
    await turns();
    expect(asked().filter((path) => path === location.pathname)).toHaveLength(1);
    expect(button.ariaBusy).toBe('true');
    answer.mockRejectedValue(new TypeError('Failed to fetch'));
    runOut();
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alert"] h1')!.textContent).toBe('Сервер не отвечает'),
    );
    expect(button.isConnected).toBe(true);
    await vi.waitFor(() => expect(button.ariaBusy).toBeNull());
  });
});
