import type { Mock } from 'vitest';

/** What the toasts say now. A refusal is handed over as a function, so its words follow the mask. */
export const said = (toast: Mock): string[] =>
  toast.mock.calls.map(([text]: unknown[]) => String(typeof text === 'function' ? text() : text));
