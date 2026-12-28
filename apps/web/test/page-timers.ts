import { afterAll } from 'vitest';

/*
 * A page takes its timers with it. Here the document of a test file goes and
 * what ticks stays: a write left waiting looks at `document.hidden` twice a
 * second (`afterWaiting`), and on a slow machine one more look comes when there
 * is no document. The run then fails with every test passed.
 */
const { setInterval: start, clearInterval: stop } = globalThis;
const ticking = new Set<ReturnType<typeof setInterval>>();

globalThis.setInterval = ((...args: Parameters<typeof start>) => {
  const timer = start(...args);
  ticking.add(timer);
  return timer;
}) as typeof setInterval;
globalThis.clearInterval = ((timer: ReturnType<typeof setInterval>) => {
  ticking.delete(timer);
  stop(timer);
}) as typeof clearInterval;

afterAll(() => ticking.forEach((timer) => stop(timer)));
