/** Under this name the reporter prints which sum of an invented plan is badly set, and how. */
export const FIGURE_FAULT = 'figure-fault';

const FAULTS = ['small', 'kopecks', 'in two', 'outside', 'cut', 'past the window'] as const;
export type FigureFault = {
  /** What is seen of the sum; null where a word is meant and not a sum. */
  sum: string | null;
  fault: (typeof FAULTS)[number];
  /** The size of what is too small, or how far it stands out of its place. */
  px: number;
};

const SUM = String.raw`[-+−]?[€$₽]?\d[\d .,]{0,30}[€$₽]?`;
const isSum = new RegExp(`^${SUM}$`);
const isLine = new RegExp(
  String.raw`^\d{3,4} (?:light|dark) \d{3}% (?:own|together): (?:${SUM}|no sum|unknown text) ` +
    `(?:${FAULTS.join('|')}), ` +
    String.raw`\d{1,5}(?:\.\d)?px$`,
);

/**
 * For a test that has made up every sum on its page, and for no other: the log of CI
 * is public. A word of the page is never named, only that it is not a sum.
 */
export function figureFaults(where: string, faults: FigureFault[]) {
  return faults.map(({ sum, fault, px }) => {
    const seen = sum?.replace(/\s+/g, ' ').trim();
    const named = seen === undefined ? 'no sum' : isSum.test(seen) ? seen : 'unknown text';
    return {
      type: FIGURE_FAULT,
      description: `${where}: ${named} ${fault}, ${+px.toFixed(1)}px`,
    };
  });
}

/** What the reporter may print: a line of the shape above, whole, or nothing. */
export const faultLine = (description?: string) =>
  description && isLine.test(description) ? description : null;
