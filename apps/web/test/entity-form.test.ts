import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { bindAmountPrivacy, InputRow } from '@magermoney/ui';
import { EntityForm, useFormCheck } from '../src/shared/forms/index.js';
import ru from '../src/locales/ru.json';
import { apiOf, mountAt } from './fixtures/income-mount.js';

/**
 * The one screen every entity is written on (X-3), and the one rule for its
 * button (Q-6): it can always be pressed, a press marks everything that is
 * wrong and puts the cursor in the first of it, and only a save in flight
 * holds it.
 */

const save = vi.fn<() => Promise<void>>();
const busy = ref(false);
const failure = ref('');

const Screen = defineComponent({
  setup() {
    const name = ref('');
    const bank = ref('');
    const { errors, check } = useFormCheck({
      name: () => (name.value === '' ? 'Впишите название' : undefined),
      bank: () => (bank.value === '' ? 'Впишите банк' : undefined),
    });
    return () =>
      h(
        EntityForm,
        {
          title: 'Новый счёт',
          submitLabel: 'Создать счёт',
          pendingLabel: 'Создаём…',
          busy: busy.value,
          error: failure.value,
          'data-testid': 'form',
          onSubmit: () => {
            if (check()) void save();
          },
        },
        {
          default: () => [
            h(InputRow, {
              label: 'Название',
              modelValue: name.value,
              error: errors.name,
              'data-testid': 'name',
              'onUpdate:modelValue': (v: string) => (name.value = v),
            }),
            h(InputRow, {
              label: 'Банк',
              modelValue: bank.value,
              error: errors.bank,
              'data-testid': 'bank',
              'onUpdate:modelValue': (v: string) => (bank.value = v),
            }),
          ],
          after: () => h('button', { type: 'button', 'data-testid': 'delete' }, 'Удалить'),
        },
      );
  },
});

const open = async (inShell = true) => {
  const { wrapper } = await mountAt(
    Screen,
    '/',
    apiOf(() => undefined),
    {},
    inShell,
  );
  await flushPromises();
  const field = (id: string) => wrapper.get(`[data-testid="${id}"] input`);
  const submit = () => wrapper.get('button[type="submit"]');
  return { wrapper, field, submit };
};

afterEach(() => {
  save.mockReset();
  busy.value = false;
  failure.value = '';
  document.body.innerHTML = '';
});

describe('the check a press on the button makes', () => {
  it('says nothing is wrong before it is asked', async () => {
    const { field, submit } = await open();
    expect(field('name').attributes('aria-invalid')).toBeUndefined();
    expect(submit().attributes('disabled')).toBeUndefined();
  });

  it('marks every wrong field, puts the cursor in the first, and saves nothing', async () => {
    const { wrapper, field } = await open();
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('Впишите название');
    expect(wrapper.text()).toContain('Впишите банк');
    expect(document.activeElement).toBe(field('name').element);
    expect(save).not.toHaveBeenCalled();
  });

  it('lets each field off as soon as it is put right, and then goes to the next', async () => {
    const { wrapper, field } = await open();
    await wrapper.get('form').trigger('submit');
    await field('name').setValue('Карман');
    expect(field('name').attributes('aria-invalid')).toBeUndefined();
    expect(field('bank').attributes('aria-invalid')).toBe('true');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(document.activeElement).toBe(field('bank').element);
    await field('bank').setValue('Банк');
    await wrapper.get('form').trigger('submit');
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('the form of an entity', () => {
  it('names itself in the bar and in a heading', async () => {
    const { wrapper } = await open(true);
    expect(wrapper.get('main h1').text()).toBe('Новый счёт');
    expect(wrapper.get('header').text()).toContain('Новый счёт');
  });

  it('leaves the wording of what is missing to the form, not to the browser', async () => {
    const { wrapper } = await open();
    expect(wrapper.get('form').attributes('novalidate')).toBeDefined();
  });

  it('is saved from the bar, and what ends the record stays under the fields', async () => {
    const { wrapper, submit } = await open();
    expect(wrapper.findAll('[type="submit"]')).toHaveLength(1);
    expect(submit().element.closest('header')).not.toBeNull();
    expect(submit().text()).toBe('Создать');
    expect(submit().attributes('aria-label')).toBe('Создать счёт');
    expect(submit().attributes('form')).toBe(wrapper.get('form').attributes('id'));
    expect(wrapper.get('header').text()).not.toContain('Удалить');
    expect(wrapper.get('main [data-testid="delete"]').text()).toBe('Удалить');
  });

  it('sends the form it belongs to', async () => {
    const { wrapper, field, submit } = await open();
    await field('name').setValue('Карман');
    await field('bank').setValue('Банк');
    (submit().element as HTMLElement).click();
    await flushPromises();
    expect(save).toHaveBeenCalledTimes(1);
    expect(wrapper.findAll('[aria-invalid="true"]')).toHaveLength(0);
  });

  it('while saving it says so, is not taken for one that is out of reach, and cannot be pressed twice', async () => {
    const { wrapper, submit } = await open();
    busy.value = true;
    await flushPromises();
    expect(submit().attributes('aria-busy')).toBe('true');
    expect(submit().attributes('disabled')).toBeUndefined();
    await vi.waitFor(() =>
      expect(submit().find('[data-testid="page-action-pending"]').text()).toBe('Создаём…'),
    );
    await submit().trigger('click');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.text()).not.toContain('Впишите название');
  });

  /* After everything else, so nothing on the screen moves as it comes; where it is seen, a browser knows. */
  it('says why the server refused at the very end, and the button has kept its focus', async () => {
    const { wrapper, submit } = await open();
    (submit().element as HTMLButtonElement).focus();
    busy.value = true;
    await flushPromises();
    failure.value = 'Не сохранилось';
    busy.value = false;
    await flushPromises();
    const alert = wrapper.get('[data-testid="form-words"] [role="alert"]');
    expect(alert.text()).toBe('Не сохранилось');
    expect(
      alert.element.compareDocumentPosition(wrapper.get('[data-testid="delete"]').element) &
        Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
    expect(wrapper.get('[data-testid="form-words"]').classes()).toContain('sticky');
    expect(document.activeElement).toBe(submit().element);
  });

  it('asks to show the amounts before it saves what cannot be seen', async () => {
    const { wrapper } = await open();
    const ask = vi.fn();
    const release = bindAmountPrivacy({
      hidden: () => true,
      label: () => '',
      reveal: () => '',
      ask,
    });
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).not.toContain('Впишите название');
    release();
  });
});

describe('the form of an entity that is being fetched', () => {
  const read = async (state: string, inShell = false) => {
    const onRetry = vi.fn();
    const Fetched = () =>
      h(
        EntityForm as never,
        {
          title: 'Изменить счёт',
          submitLabel: 'Сохранить',
          state,
          problem: 'Счёт не загрузился',
          missing: 'Счёт не найден',
          onRetry,
        } as never,
        { default: () => h('i', { 'data-testid': 'fields' }) },
      );
    const { wrapper } = await mountAt(
      defineComponent(() => Fetched),
      '/',
      apiOf(() => undefined),
      {},
      inShell,
    );
    return { wrapper, onRetry };
  };

  it.each(['loading', 'failed', 'offline', 'missing'])(
    '%s: shows no form to fill in',
    async (s) => {
      const { wrapper } = await read(s);
      expect(wrapper.find('form').exists()).toBe(false);
      expect(wrapper.find('[data-testid="fields"]').exists()).toBe(false);
      /* The screen is still named, so whoever arrives by a link hears where they are. */
      expect(wrapper.get('h1').text()).toBe('Изменить счёт');
    },
  );

  it('has the place of its button from the start, so nothing jumps when the fields come', async () => {
    const mark = (w: Awaited<ReturnType<typeof read>>['wrapper']) =>
      w.find('[data-testid="form-submit"]');
    const { wrapper } = await read('loading', true);
    expect(mark(wrapper).attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-slot="skeleton-fields"]').exists()).toBe(true);
    expect(mark((await read('missing', true)).wrapper).exists()).toBe(false);
  });

  it('says that the record is gone', async () => {
    expect((await read('missing')).wrapper.text()).toContain('Счёт не найден');
  });

  it('offers to ask again when the answer did not come', async () => {
    const { wrapper, onRetry } = await read('failed');
    expect(wrapper.get('[role="alert"]').text()).toContain('Счёт не загрузился');
    expect(wrapper.text()).toContain(ru.readState.retry);
    await wrapper.get('[role="alert"] button').trigger('click');
    expect(onRetry).toHaveBeenCalled();
  });
});
