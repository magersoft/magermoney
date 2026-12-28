/** A place in the code as it was built: `bun run where` finds the source of it. */
export interface Frame {
  file: string;
  line?: number;
  column?: number;
}

/** So many are enough to find the place, and a loop has thousands. */
const MOST = 30;

/** `name-hash.js`, as the build calls its files. */
const BUILT = /^\/assets\/([\w.-]+-[\w-]{8}\.js)$/;

/** `URL.parse` came to Safari with version 18 only. */
function urlOf(address: string): URL | undefined {
  try {
    return new URL(address);
  } catch {
    return undefined;
  }
}

/**
 * The file of the app an address names. The page's own address may hold the id of
 * a record, so whatever is not a file of the build is called `index.html`.
 */
export function webFile(address: string, origin: string): string | undefined {
  const url = urlOf(address);
  if (!url || url.origin !== origin) return undefined;
  const built = BUILT.exec(url.pathname)?.[1];
  if (built) return `assets/${built}`;
  return url.pathname === '/sw.js' ? 'sw.js' : 'index.html';
}

/** The bundle of the function, or a source file where the API runs from its sources. */
export const apiFile = (address: string): string | undefined =>
  /(?:^|\/)(index\.mjs)$/.exec(address)?.[1] ??
  /\/((?:apps\/api|packages\/[a-z-]+)\/src\/[\w/-]+\.ts)$/.exec(address)?.[1];

/** V8 writes the text of the error over the stack, and a text may look like a place. */
function withoutText(stack: string, text: string): string {
  const at = text ? stack.indexOf(text) : -1;
  // Only over the stack: a short text may be a part of a file's name.
  return at >= 0 && !stack.slice(0, at).includes('\n') ? stack.slice(at + text.length) : stack;
}

/** The innermost first. Names of functions are left out: some engines give the name of the object too. */
export function framesOf(
  stack: string,
  text: string,
  fileOf: (address: string) => string | undefined,
): Frame[] {
  const frames: Frame[] = [];
  for (const row of withoutText(stack, text).split('\n')) {
    const place = /^\s+at (?:.*\()?(.+?):(\d+):(\d+)\)?$|^[^@]*@(.+?):(\d+):(\d+)$/.exec(row);
    if (!place) continue;
    const file = fileOf((place[1] ?? place[4])!.replace(/^async /, ''));
    if (!file) continue;
    frames.push({
      file,
      line: Number(place[2] ?? place[5]),
      column: Number(place[3] ?? place[6]),
    });
    if (frames.length === MOST) break;
  }
  return frames;
}
