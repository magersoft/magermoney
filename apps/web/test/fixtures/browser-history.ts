import { vi } from 'vitest';

/**
 * The history of a browser as it is to a page: a step asked for is made later,
 * the page is told once it is made, and a step still on its way may be taken
 * away by another. Stands in place of `window.history` and `location`, so what
 * is tested is the router's own history over it.
 */
export function browserHistory(first: string) {
  const at = (url: string) => {
    const { pathname, search, hash } = new URL(url, 'https://app.test');
    return { pathname, search, hash, host: 'app.test', protocol: 'https:' };
  };
  const entries: { url: string; state: unknown }[] = [{ url: first, state: null }];
  let index = 0;
  const location = at(first);
  /** Steps the page itself has asked for, not made yet. */
  let asked: number[] = [];
  /** How long each of the next steps takes; with none left they wait for `arrive`. */
  let slow: number[] = [];
  let made: ReturnType<typeof setTimeout>[] = [];
  const put = (state: unknown, url: string) => {
    entries[index] = { url: new URL(url, 'https://app.test').href, state: structuredClone(state) };
    Object.assign(location, at(url));
  };
  const history = {
    get state() {
      return entries[index]!.state;
    },
    get length() {
      return entries.length;
    },
    pushState(state: unknown, _: string, url: string) {
      entries.length = ++index;
      put(state, url);
    },
    replaceState: (state: unknown, _: string, url: string) => put(state, url || location.pathname),
    go(steps: number) {
      const wait = slow.length ? slow.shift() : undefined;
      if (wait === undefined) asked.push(steps);
      else made.push(setTimeout(() => step(steps), wait));
    },
  };
  const step = (by: number): boolean => {
    if (!by || !entries[index + by]) return false;
    index += by;
    Object.assign(location, at(entries[index]!.url));
    /* The event of happy-dom comes without its state. */
    const event = Object.assign(new Event('popstate'), { state: entries[index]!.state });
    window.dispatchEvent(event);
    return true;
  };
  vi.stubGlobal('history', history);
  vi.stubGlobal('location', location);
  return {
    /** The person goes this far, past what the page has asked for. */
    person: step,
    /** The first step the page has asked for is made. */
    arrive: () => (asked.length ? step(asked.shift()!) : false),
    /** The next steps the page asks for are made by themselves, each after so many milliseconds. */
    takes: (...waits: number[]) => void (slow = waits),
    /** What the page has asked for never happens: another move has taken its place. */
    lose() {
      made.forEach(clearTimeout);
      made = [];
      asked = [];
    },
    get waiting() {
      return asked.length;
    },
    get address() {
      return location.pathname;
    },
    get depth() {
      return index;
    },
  };
}
