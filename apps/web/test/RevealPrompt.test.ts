import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { computed, defineComponent, h, ref } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import { amountsHidden, revealFirst } from '@magermoney/ui';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { PRIVACY_KEY } from '../src/shared/privacy';
import RevealPrompt from '../src/shared/privacy/RevealPrompt.vue';

/**
 * The question «show amounts?» over a form with one button that saves. The
 * button saves nothing until amounts are shown and it is pressed again.
 */
const save = vi.fn();
let app: VueWrapper;

async function open(locale: 'ru' | 'en' = 'ru', amount = '7') {
  const masked = ref(true);
  const Screen = defineComponent(
    () => () =>
      h('form', [
        h('input', { 'data-testid': 'off', disabled: true }),
        h('input', { 'data-testid': 'amount' }),
        h(
          'button',
          {
            type: 'button',
            'data-testid': 'save',
            disabled: !amountsHidden() && amount === '',
            onClick: () => revealFirst() && save(),
          },
          'save',
        ),
      ]),
  );
  app = mount(
    defineComponent(() => () => h('div', [h(RevealPrompt), h(Screen)])),
    {
      attachTo: document.body,
      global: {
        plugins: [
          createI18n({ legacy: false, locale, messages: { ru, en } }),
          createRouter({
            history: createMemoryHistory(),
            routes: [{ path: '/', component: Screen }],
          }),
        ],
        provide: {
          [PRIVACY_KEY as symbol]: {
            masked,
            saved: computed(() => true),
            tabOnly: computed(() => false),
            enabled: ref(false),
            covered: ref(false),
            closed: ref(false),
            revealHere: () => (masked.value = false),
          },
        },
      },
    },
  );
  await flushPromises();
  find('save').focus();
}
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const prompt = () => document.querySelector<HTMLElement>('[data-testid="reveal-amounts"]');
const show = () => [...prompt()!.querySelectorAll('button')].at(-1)!;
/** What a browser does with Enter on a button: a press for every keydown, held or not. */
async function enter(repeat = false) {
  const at = document.activeElement as HTMLElement;
  if (
    at.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }),
    )
  )
    at.click();
  await settled();
}
const letGo = () =>
  document.activeElement!.dispatchEvent(
    new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }),
  );
/** The dialog hands the focus back a timer after it is gone. */
async function settled() {
  await flushPromises();
  await new Promise((r) => setTimeout(r, 5));
  await flushPromises();
}

afterEach(() => {
  app.unmount();
  document.body.innerHTML = '';
  save.mockReset();
});

describe('the question before a hidden amount is saved', () => {
  it('saves nothing for an Enter held on «show», and saves for the next press', async () => {
    await open();
    find('save').click();
    await settled();
    show().focus();
    await enter();
    expect(prompt()).toBeNull();
    expect(document.activeElement).toBe(find('save'));

    await enter(true);
    await enter(true);
    expect(save).not.toHaveBeenCalled();

    letGo();
    await enter();
    expect(save).toHaveBeenCalledOnce();
  });

  it('is not answered by the Enter that asked it, still held', async () => {
    await open();
    await enter();
    const asked = prompt()!;
    asked.querySelector('button')!.focus();
    await enter(true);
    await enter(true);
    expect(prompt()).toBe(asked);
    letGo();
    show().focus();
    await enter();
    expect(prompt()).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it('is not asked again and again by an Enter held on «keep hidden»', async () => {
    await open();
    find('save').click();
    await settled();
    prompt()!.querySelector('button')!.focus();
    await enter();
    expect(prompt()).toBeNull();
    await enter(true);
    expect(prompt()).toBeNull();
    letGo();
    await enter();
    expect(prompt()).not.toBeNull();
  });

  it('lets go of the keyboard afterwards: a held Enter elsewhere is nobody’s business', async () => {
    await open();
    find('save').click();
    await settled();
    show().click();
    await settled();
    await enter();
    await enter(true);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('gives the focus to a live field when the button that asked is off by then', async () => {
    await open('ru', '');
    find('save').click();
    await settled();
    show().click();
    await settled();
    expect((find('save') as HTMLButtonElement).disabled).toBe(true);
    expect(document.activeElement).toBe(find('amount'));
  });

  it.each([
    ['ru', 'нажмите ещё раз'],
    ['en', 'press the button again'],
  ] as const)('says in %s that the action has to be repeated', async (locale, words) => {
    await open(locale);
    find('save').click();
    await settled();
    expect(prompt()!.textContent).toContain(words);
  });
});
