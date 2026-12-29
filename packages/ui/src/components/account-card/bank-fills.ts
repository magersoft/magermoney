import type { CardFill } from './palette';

export const GRAPHITE = { l: 0.42, c: 0.022, h: 265, ink: 'light' } as const satisfies CardFill;
/** Order of arrival, including archived providers (docs/design/accounts.md). */
export const BANK_FILLS = [
  { l: 0.5, c: 0.118, h: 242, ink: 'light' },
  { l: 0.51, c: 0.205, h: 335, ink: 'light' },
  { l: 0.75, c: 0.155, h: 52, ink: 'dark' },
  { l: 0.5, c: 0.225, h: 302, ink: 'light' },
  { l: 0.83, c: 0.158, h: 85, ink: 'dark' },
  { l: 0.48, c: 0.08, h: 200, ink: 'light' },
  { l: 0.8, c: 0.11, h: 350, ink: 'dark' },
  { l: 0.36, c: 0.105, h: 262, ink: 'light' },
  { l: 0.47, c: 0.092, h: 112, ink: 'light' },
  { l: 0.75, c: 0.115, h: 290, ink: 'dark' },
  { l: 0.4, c: 0.125, h: 358, ink: 'light' },
  { l: 0.43, c: 0.07, h: 62, ink: 'light' },
] as const satisfies readonly CardFill[];
