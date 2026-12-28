import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import page from '../index.html?raw';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { WAIT_LIMIT_MS } from '../src/shared/layout/start-wait';

/** The page as it is before any file of the app has come (TASK-154, ADR 0029). */
const script = /<script>([\s\S]*?)<\/script>/.exec(page)![1]!;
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
    document.body.innerHTML = /<body>([\s\S]*)<script/.exec(page)![1]!;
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
    document.body.innerHTML = /<body>([\s\S]*)<script/.exec(page)![1]!;
    pass(500);
    expect(document.querySelector('h1')).not.toBeNull();
    state.mockRestore();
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
