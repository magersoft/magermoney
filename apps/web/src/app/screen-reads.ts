import {
  defineComponent,
  hasInjectionContext,
  inject,
  onScopeDispose,
  provide,
  type InjectionKey,
} from 'vue';
import { useQueryClient, type Query } from '@tanstack/vue-query';

/**
 * Which answers the open screen is made of. The shell reads for itself too:
 * the "+" holds the accounts on every screen, so that they are there when it
 * opens. Such an answer says nothing of the screen beside it.
 *
 * TanStack knows that a query is read, not by whom. But a component subscribes
 * while it is being set up, and there it is known whether it stands inside the
 * screen (`ScreenReads`, around the `RouterView`). A reader that subscribes
 * outside any setup cannot be told, and counts as the screen's.
 */
const ON_SCREEN: InjectionKey<true> = Symbol('on-screen');
const shellReaders = new WeakSet<object>();

/** Everything inside is the screen. */
export const ScreenReads = defineComponent({
  name: 'ScreenReads',
  setup(_, { slots }) {
    provide(ON_SCREEN, true);
    return () => slots.default?.();
  },
});

/** From the account's root, before any part of the shell reads. */
export function followShellReads(): void {
  const cache = useQueryClient().getQueryCache();
  onScopeDispose(
    cache.subscribe((event) => {
      if (event.type === 'observerAdded' && hasInjectionContext() && !inject(ON_SCREEN, false))
        shellReaders.add(event.observer);
    }),
  );
}

export const isOnScreen = (query: Query): boolean =>
  query.observers.some((reader) => !shellReaders.has(reader));
