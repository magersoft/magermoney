import { mount, DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { createI18n } from 'vue-i18n';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindAmountPrivacy } from '@magermoney/ui';
import ru from '../src/locales/ru.json';
import SavedBefore from '../src/shared/forms/SavedBefore.vue';
import { ApiError } from '../src/shared/api/client.js';
import { SavedBeforeError } from '../src/shared/api/idempotency.js';

const ID = '33333333-3333-4333-8333-333333333333';
let wrapper: VueWrapper;
let letGo: () => void;

async function ask({ hidden = false, saved = true, same = false, only = '' } = {}) {
  const reveal = vi.fn();
  letGo = bindAmountPrivacy({
    hidden: () => hidden,
    label: () => '',
    reveal: () => '',
    ask: reveal,
  });
  const settle = vi.fn();
  const refusal = new ApiError(
    same ? 201 : 422,
    'idempotency_key_reused',
    '',
    undefined,
    undefined,
    saved ? { id: ID } : undefined,
  );
  wrapper = mount(SavedBefore, {
    props: { failure: new SavedBeforeError(refusal, settle), ...(only ? { only } : {}) },
    global: { plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru } })] },
    attachTo: document.body,
  }) as unknown as VueWrapper;
  await flushPromises();
  return { settle, reveal };
}
afterEach(() => {
  wrapper.unmount();
  letGo();
  document.body.innerHTML = '';
});
const question = () => new DOMWrapper(document.body).get('[data-testid="saved-before"]');
const button = (what: string) => question().find(`[data-testid="saved-before-${what}"]`);

describe('the question about a record that is saved already', () => {
  it('writes nothing while amounts are hidden, and asks to show them', async () => {
    const { settle, reveal } = await ask({ hidden: true });
    await button('another').trigger('click');
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('another')).toBeUndefined();
    expect(settle).not.toHaveBeenCalled();
  });

  it('writes one more once they are shown', async () => {
    const { settle } = await ask();
    await button('another').trigger('click');
    expect(wrapper.emitted('another')).toHaveLength(1);
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it.each([
    { what: 'other values', given: {}, next: ru.form.savedBefore.fix },
    {
      what: 'other values, and no word of which record it is',
      given: { saved: false },
      next: ru.form.savedBefore.find,
    },
    { what: 'the same values', given: { same: true }, next: ru.form.savedBefore.twin },
    { what: 'one there can be only one of', given: { only: 'Одна в день.' }, next: 'Одна в день.' },
  ])('offers in words only what it has a button for: $what', async ({ given, next }) => {
    await ask(given);
    const { changed, same } = ru.form.savedBefore;
    expect(question().text()).toContain(`${'same' in given ? same : changed} ${next}`);
    expect(button('open').exists()).toBe(!('saved' in given));
    expect(button('another').exists()).toBe(!('only' in given));
  });
});
