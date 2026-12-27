import { hasInjectionContext, inject, provide, type InjectionKey } from 'vue';

const KEY: InjectionKey<() => Promise<unknown>> = Symbol('mm:after-save');

/**
 * Where a form goes once it is saved, when the screen around it is not the
 * form's own: the first run asks a question, and its answer comes back to it.
 * A form anywhere else goes to its record or its list, as it says itself.
 */
export const provideAfterSave = (go: () => Promise<unknown>): void => provide(KEY, go);

/** For `useDraft`: undefined where the form is on its own. */
export const useAfterSave = (): (() => Promise<unknown>) | undefined =>
  hasInjectionContext() ? inject(KEY, undefined) : undefined;
