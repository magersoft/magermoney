import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import page from '../index.html?raw';

/** Two fingers do not zoom the page (TASK-194). What a browser does with it: `e2e/page-scale.spec.ts`. */
const script = /<script>([\s\S]*?)<\/script>/.exec(page)![1]!;
const root = document.documentElement;
let scale = 1;
let touch = true;
const view = Object.defineProperty(new EventTarget(), 'scale', { get: () => scale });

beforeEach(() => {
  vi.useFakeTimers();
  scale = 1;
  touch = true;
  vi.stubGlobal('visualViewport', view);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(any-pointer: coarse)' && touch,
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  root.removeAttribute('data-zoomed');
});
/** The listeners of one run answer for all that follow, as they ask anew each time. */
const run = () => new Function(script)();
const gesture = (name: string) => {
  const event = new Event(name, { bubbles: true, cancelable: true });
  document.body.dispatchEvent(event);
  return event.defaultPrevented ? 'held' : 'let through';
};

describe('the scale of the page', () => {
  it('is fixed for a browser that listens to the page', () => {
    const viewport = /name="viewport"\s+content="([^"]*)"/.exec(page)![1]!;
    expect(viewport.split(', ')).toEqual(
      expect.arrayContaining(['maximum-scale=1', 'user-scalable=no', 'viewport-fit=cover']),
    );
  });

  it('is not changed by the fingers in Safari', () => {
    run();
    expect([gesture('gesturestart'), gesture('gesturechange')]).toEqual(['held', 'held']);
  });

  it('can be put back where the page was left zoomed, and holds from then on', () => {
    scale = 1.6;
    run();
    expect(root.hasAttribute('data-zoomed')).toBe(true);
    expect(gesture('gesturestart')).toBe('let through');
    scale = 1;
    view.dispatchEvent(new Event('resize'));
    expect(root.hasAttribute('data-zoomed')).toBe(false);
    expect(gesture('gesturestart')).toBe('held');
  });

  it('stays the browser’s own where there is no touch screen', () => {
    touch = false;
    run();
    expect(gesture('gesturestart')).toBe('let through');
  });
});
