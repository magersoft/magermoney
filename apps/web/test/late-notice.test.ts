import { afterEach, expect, it } from 'vitest';
import { mount, type VueWrapper } from '@vue/test-utils';
import { h, nextTick, ref } from 'vue';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createPinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { Toaster } from '@magermoney/ui';
import { useWriteWords } from '../src/app/write-words.js';
import ru from '../src/locales/ru.json' with { type: 'json' };
import { ApiError } from '../src/shared/api/client.js';
import { tellLate } from '../src/shared/api/late-answers.js';

/*
 * The notice as it is drawn: a reader is told of what is added to the live region or
 * changed in it, so the promise of a list may only be taken out of it.
 */
let wrapper: VueWrapper;
afterEach(() => wrapper.unmount());

const settle = async () => {
  await nextTick();
  await new Promise((done) => setTimeout(done, 60));
};

it.each([
  ['by itself', false],
  ['with a refusal', true],
])('loses the promise of a list that has been read, and says nothing anew: %s', async (_, two) => {
  wrapper = mount(
    {
      setup() {
        useWriteWords();
        return () => h(Toaster);
      },
    },
    {
      attachTo: document.body,
      global: {
        plugins: [
          createPinia(),
          [VueQueryPlugin, { queryClient: new QueryClient() }],
          createI18n({ legacy: false, locale: 'ru', messages: { ru } }),
        ],
      },
    },
  );
  const unlisted = ref(true);
  tellLate({ kind: 'goal', unlisted });
  if (two) tellLate({ kind: 'asset', failure: new ApiError(500, 'WHATEVER', 'No') });
  await settle();
  const live = document.querySelector('[aria-live]')!;
  const notice = live.querySelector('[data-sonner-toast]')!;
  expect(notice.textContent).toContain('Цель: запись сохранена');
  expect(notice.textContent).toContain(ru.write.why.unlisted);

  const heard: string[] = [];
  const look = new MutationObserver((changes) => {
    for (const { type, target, addedNodes } of changes) {
      if (type === 'characterData') heard.push(target.textContent ?? '');
      for (const node of addedNodes) heard.push(node.textContent ?? '');
    }
  });
  look.observe(live, { subtree: true, childList: true, characterData: true });
  unlisted.value = false;
  await settle();
  look.disconnect();
  expect(live.querySelectorAll('[data-sonner-toast]')).toHaveLength(1);
  expect(live.querySelector('[data-sonner-toast]')).toBe(notice);
  expect(notice.getAttribute('data-removed')).toBe('false');
  expect(notice.textContent).toContain('Цель: запись сохранена');
  expect(notice.textContent).not.toContain(ru.write.why.unlisted);
  if (two)
    expect(notice.textContent).toContain(`Актив: изменения не сохранены. ${ru.write.why.failed}`);
  expect(heard.join('')).toBe('');
});
