import { defineComponent, effectScope, h, nextTick, shallowRef } from 'vue';
import { mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { provideAfterSave, useDraft } from '@/shared/forms';

const replace = vi.hoisted(() => vi.fn());
vi.mock('vue-router', async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ replace }),
}));
beforeEach(() => replace.mockClear());

const BLANK = { name: '', amount: '', currency: 'USD' };
const RECORD = { name: 'Работа', amount: '100', currency: 'EUR' };

function draftOf(record?: typeof BLANK) {
  const scope = effectScope();
  const stored = shallowRef(record);
  const draft = scope.run(() => {
    const made = useDraft('goal', BLANK, [['amount', 'currency']]);
    if (record)
      made.fillFrom(
        () => stored.value,
        (r) => r,
      );
    return made;
  })!;
  return { draft, scope, stored };
}
const refused = () => Promise.reject(new Error('refused'));

it('takes no default once it is being saved', async () => {
  const { draft } = draftOf();
  draft.put({ currency: 'RUB' });
  draft.form.name = 'Работа';
  let answer!: () => void;
  const sent = draft.send(() => new Promise<void>((done) => (answer = done)));
  draft.put({ currency: 'EUR' });
  expect(draft.form.currency).toBe('RUB');
  answer();
  await sent;
  draft.put({ currency: 'EUR' });
  expect(draft.form.currency).toBe('RUB');
});

it('lets go of everything that is one answer with the field', () => {
  const { draft } = draftOf(RECORD);
  draft.form.name = 'Моё';
  draft.form.amount = '5';
  draft.form.currency = 'RUB';
  draft.release('amount');
  expect(draft.form).toEqual({ ...RECORD, name: 'Моё' });
  expect(['name', 'amount', 'currency'].filter((f) => draft.touched(f as 'name'))).toEqual([
    'name',
  ]);
});

it('lets go of a field to what the record became while the save was refused', async () => {
  const { draft, stored } = draftOf(RECORD);
  draft.form.amount = '5';
  await expect(draft.send(refused)).rejects.toThrow('refused');
  stored.value = { name: 'С другого устройства', amount: '7', currency: 'GEL' };
  await nextTick();
  expect(draft.form).toEqual({ ...RECORD, amount: '5' });
  draft.release('amount');
  expect(draft.form).toEqual({ name: 'Работа', amount: '7', currency: 'GEL' });
});

it('takes the person to the saved record', async () => {
  const { draft } = draftOf(RECORD);
  await draft.leave('/plan');
  expect(replace.mock.calls).toEqual([['/plan']]);
});

it('takes nobody anywhere once the form is gone, though nothing said it was being left', async () => {
  const { draft, scope } = draftOf(RECORD);
  scope.stop();
  await draft.leave('/plan');
  expect(replace).not.toHaveBeenCalled();
});

it('takes nobody back who is on the way to another screen', async () => {
  const { draft } = draftOf(RECORD);
  draft.away(true);
  await draft.leave('/plan');
  expect(replace).not.toHaveBeenCalled();
});

it('goes where the screen around the form says, not where the form alone would', async () => {
  const go = vi.fn(async () => undefined);
  let draft!: ReturnType<typeof useDraft<typeof BLANK>>;
  const Form = defineComponent(() => {
    draft = useDraft('goal', BLANK);
    return () => null;
  });
  const wrapper = mount(
    defineComponent(() => {
      provideAfterSave(go);
      return () => h(Form);
    }),
  );
  draft.form.name = 'Работа';
  await draft.leave('/plan');
  expect(go).toHaveBeenCalledOnce();
  expect(replace).not.toHaveBeenCalled();
  expect(draft.unsaved.value).toBe(false);

  /* The person has gone already: the answer does not bring them back here either. */
  wrapper.unmount();
  await draft.leave('/plan');
  expect(go).toHaveBeenCalledOnce();
});
