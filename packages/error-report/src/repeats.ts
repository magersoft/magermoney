/** Where the marks outlive the page. Either half may throw: the device may refuse. */
export interface Memory {
  read(): string | null;
  write(marks: string): void;
}

export interface Limits {
  /** The same failure is told again only after this long, ms. */
  hold: number;
  /** So many different ones are told in that time. */
  most: number;
  memory?: Memory;
  now?: () => number;
}

/** Short, and says nothing of what it was made from (cyrb53). */
function markOf(key: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/**
 * Answers whether a failure is to be told. Asked is told: whether the report has
 * arrived nobody knows, and a service that does not answer must not be asked a
 * hundred times.
 */
export function createRepeats({ hold, most, memory, now = Date.now }: Limits) {
  let marks = new Map<string, number>();

  /** Other tabs write there too, so it is read every time. */
  const recall = () => {
    try {
      const kept: unknown = JSON.parse(memory?.read() ?? 'null');
      for (const [mark, at] of Object.entries(kept ?? {}))
        if (typeof at === 'number') marks.set(mark, Math.max(at, marks.get(mark) ?? 0));
    } catch {
      /* Then this page remembers by itself. */
    }
    // A mark from the future is one of a clock that was put back.
    marks = new Map([...marks].filter(([, at]) => Math.abs(now() - at) < hold));
  };

  return (key: string): boolean => {
    recall();
    const mark = markOf(key);
    if (marks.has(mark) || marks.size >= most) return false;
    marks.set(mark, now());
    try {
      memory?.write(JSON.stringify(Object.fromEntries(marks)));
    } catch {
      /* As above. */
    }
    return true;
  };
}
