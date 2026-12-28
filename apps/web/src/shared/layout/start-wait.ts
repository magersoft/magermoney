import { onScopeDispose, readonly, ref, type Ref } from 'vue';

/**
 * How long a person looks at a wait before they are told of it and given a way
 * out. `index.html` counts the same from the opening of the app, because its
 * message must come even when no file of the app did (ADR 0029).
 */
export const WAIT_LIMIT_MS = 10_000;

/** Until the first screen is there, every wait is a part of one start and shares its clock. */
let opening = true;
/** The parts of the first screen that are on their way. */
let parts = 0;

/** The built page lets nothing wait for its styles but this (`vite.config.ts`). Failed ones are not waited for. */
export function stylesApplied(): Promise<unknown> {
  const link = document.querySelector('link[rel="stylesheet"][media="print"]');
  if (!link) return Promise.resolve();
  return new Promise((resolve) => {
    link.addEventListener('load', resolve);
    link.addEventListener('error', resolve);
  });
}

/** There is something of the app to look at: the page's own message steps aside. */
export function revealApp(): void {
  document.getElementById('slow-start')?.remove();
}

/** The first screen is there. What is waited for after this has the whole limit to itself. */
export function endOpening(): void {
  opening = false;
}

/** The first screen waits for this too, however it ends. */
export function opens<T>(part: Promise<T>): Promise<T> {
  parts++;
  return part.finally(() => {
    parts--;
    endOpening();
  });
}

/** The app is on the page: unless a part of it is still to come, nothing is opening any more. */
export function settleOpening(): void {
  if (!parts) endOpening();
}

/** Turns true once the wait that began with this scope has taken too long. */
export function useLate(): Readonly<Ref<boolean>> {
  const late = ref(opening && document.documentElement.dataset.start === 'slow');
  const tell = () => void (late.value = true);
  const told = () => opening && tell();
  const timer = setTimeout(tell, WAIT_LIMIT_MS);
  document.addEventListener('slow-start', told);
  onScopeDispose(() => {
    clearTimeout(timer);
    document.removeEventListener('slow-start', told);
  });
  return readonly(late);
}
