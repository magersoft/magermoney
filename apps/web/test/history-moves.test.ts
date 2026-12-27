import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed, defineComponent, h, ref } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { LeaveGuard } from '@/shared/forms';
import { onHistoryMove } from '@/shared/layout/history-moves';
import { PRIVACY_KEY } from '@/shared/privacy';
import RevealPrompt from '@/shared/privacy/RevealPrompt.vue';

const Screen = defineComponent(() => () => h('p'));
const routerOf = () => {
  const history = createMemoryHistory();
  const listen = vi.spyOn(history, 'listen');
  const paths = ['/', '/a', '/b'];
  const router = createRouter({
    history,
    routes: paths.map((path) => ({ path, component: Screen })),
  });
  return { router, listen };
};
afterEach(() => (document.body.innerHTML = ''));

/**
 * The router never lets go of a function its history was given: it keeps the
 * one that takes the listener away, and with it the whole screen that asked.
 */
describe('listening to Back and Forward', () => {
  it('asks the history once, however many screens come and go', async () => {
    const { router, listen } = routerOf();
    await router.push('/');
    const before = listen.mock.calls.length;
    const privacy = {
      masked: ref(true),
      saved: computed(() => true),
      tabOnly: computed(() => false),
      enabled: ref(false),
      covered: ref(false),
      closed: ref(false),
      revealHere: () => {},
    };
    for (let visit = 0; visit < 5; visit++)
      mount(
        defineComponent(() => () => [h(LeaveGuard, { when: () => true }), h(RevealPrompt)]),
        {
          global: {
            plugins: [router, createI18n({ legacy: false, locale: 'en', messages: { ru, en } })],
            provide: { [PRIVACY_KEY as symbol]: privacy },
          },
        },
      ).unmount();
    expect(listen.mock.calls.length - before).toBeLessThanOrEqual(1);
  });

  it('tells every screen that is there how far the move goes, and no other', async () => {
    const { router } = routerOf();
    await router.push('/a');
    await router.push('/b');
    const heard: string[] = [];
    const listener = (name: string) =>
      mount(
        defineComponent(() => {
          onHistoryMove(router, (_to, _from, { delta }) => heard.push(`${name} ${delta}`));
          return () => h('p');
        }),
      );
    const gone = listener('gone');
    listener('here');
    listener('too');
    gone.unmount();

    router.back();
    expect(heard).toEqual(['here -1', 'too -1']);
  });

  it('keeps two routers apart', async () => {
    const [one, two] = [routerOf().router, routerOf().router];
    await one.push('/a');
    await two.push('/a');
    const heard = vi.fn();
    mount(
      defineComponent(() => {
        onHistoryMove(one, heard);
        return () => h('p');
      }),
    );
    two.back();
    expect(heard).not.toHaveBeenCalled();
    one.back();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
