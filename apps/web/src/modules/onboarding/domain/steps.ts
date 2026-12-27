/**
 * The steps of the first run, in their order. Each asks one question except the
 * last, which has none: there the run is finished.
 */
export const STEPS = ['currencies', 'accounts', 'income', 'goal', 'budget', 'ready'] as const;
export type Step = (typeof STEPS)[number];

/** How many of them ask something: what «step 2 of 5» counts. */
export const QUESTIONS = STEPS.length - 1;

/** Every address of the run is under this one, and this one itself starts it over. */
export const START = '/start';

export const isStep = (value: unknown): value is Step => STEPS.includes(value as Step);
export const inFirstRun = (path: string): boolean => path === START || path.startsWith(`${START}/`);
/** The step an address of the run is on, a form of it included. */
export const stepOf = (path: string): Step | undefined => {
  const step = path.split('/')[2];
  return inFirstRun(path) && isStep(step) ? step : undefined;
};
export const pathOf = (step: Step): string => `${START}/${step}`;
export const firstPath = pathOf(STEPS[0]);
export const after = (step: Step): Step => STEPS[STEPS.indexOf(step) + 1] ?? step;
