import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { ApiError } from '../src/shared/api/client.js';
import { RecordChangedError } from '../src/shared/api/edits.js';
import DeleteQuestion from '../src/shared/forms/DeleteQuestion.vue';
import { useDeleteQuestion } from '../src/shared/forms/use-delete-question.js';
import { WAIT_LIMIT_MS } from '../src/shared/layout/start-wait.js';
import ru from '../src/locales/ru.json';

/**
 * What the question looks like is a file of its own, and a file may not come. The person
 * has pressed «Delete» and has to hear that nothing was.
 */

const { toast, fetchFile } = vi.hoisted(() => ({
  toast: vi.fn<(words: () => string) => void>(),
  fetchFile: vi.fn<(load: () => Promise<object>) => Promise<object>>(),
}));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});
vi.mock('@/shared/layout/lazy-component', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/shared/layout/lazy-component.js')>();
  return {
    ...actual,
    useLazyComponent: (load: () => Promise<object>) =>
      actual.useLazyComponent(() => fetchFile(load)),
  };
});

const i18n = createI18n({ legacy: false, locale: 'ru', messages: { ru } });
const goal = { id: '1', name: 'Trip', targetAmount: '200', currency: 'USD' };
const asked = () => document.querySelector('[data-testid="goal-delete-question"]') !== null;
const said = () => toast.mock.calls.map(([words]) => words());
function open(onConfirm = () => {}) {
  const question = useDeleteQuestion<typeof goal>();
  mount(DeleteQuestion, {
    props: {
      question,
      title: 'Удалить?',
      body: '',
      confirm: 'Удалить',
      cancel: 'Отмена',
      names: ['targetAmount'],
      testid: 'goal-delete',
      onConfirm,
    } as never,
    global: { plugins: [i18n] },
    attachTo: document.body,
  });
  return question;
}
const lost = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: x'));

enableAutoUnmount(afterEach);
beforeEach(() => {
  toast.mockClear();
  fetchFile.mockReset();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => vi.useRealTimers());

it('says nothing of a file that did not come until it is needed, and asks for it again then', async () => {
  fetchFile.mockImplementationOnce(lost);
  const question = open();
  await flushPromises();
  expect(toast).not.toHaveBeenCalled();

  fetchFile.mockImplementationOnce((load) => load());
  question.ask(goal);
  await vi.waitFor(() => expect(asked()).toBe(true));
  expect(toast).not.toHaveBeenCalled();
});

it('says that nothing was deleted when it does not come, and asks at the next press', async () => {
  fetchFile.mockImplementation(lost);
  const question = open();
  await flushPromises();
  question.ask(goal);
  await flushPromises();
  expect(said()).toEqual([ru.errors.deleteUnasked]);
  expect(question.open.value).toBe(false);

  fetchFile.mockImplementation((load) => load());
  question.ask(goal);
  await vi.waitFor(() => expect(asked()).toBe(true));
  expect(toast).toHaveBeenCalledTimes(1);
});

it('says so of one that keeps silent', async () => {
  fetchFile.mockImplementation(() => new Promise(() => {}));
  const question = open();
  question.ask(goal);
  await flushPromises();
  expect(toast).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(WAIT_LIMIT_MS);
  expect(said()).toEqual([ru.errors.deleteUnasked]);
  expect(question.open.value).toBe(false);
});

it('takes one answer: a second tap on its way out deletes nothing more', async () => {
  fetchFile.mockImplementation((load) => load());
  const confirmed = vi.fn();
  const question = open(confirmed);
  question.ask(goal);
  await vi.waitFor(() => expect(asked()).toBe(true));
  const button = document.querySelector<HTMLElement>('[data-testid="goal-delete-confirm"]')!;
  button.click();
  button.click();
  expect(confirmed).toHaveBeenCalledTimes(1);
  expect(confirmed).toHaveBeenCalledWith(goal);
});

it('says why when it was the record that had changed', async () => {
  fetchFile.mockImplementation(lost);
  const question = open();
  await flushPromises();
  question.askAgain(
    new RecordChangedError(
      new ApiError(409, 'record_changed', ''),
      { ...goal, targetAmount: '777' },
      { mine: { targetAmount: '200' }, rest: {}, fields: ['targetAmount'], again: [] },
    ),
  );
  await flushPromises();
  expect(said()).toEqual([ru.errors.deleteChanged]);
});

it.each(['the screen', 'nobody'])(
  'leaves the focus where %s has put it while it was closing',
  async (by) => {
    fetchFile.mockImplementation((load) => load());
    document.body.innerHTML = '<main><h1>Trip</h1><h2 tabindex="-1">History</h2></main>';
    const asker = document.createElement('button');
    document.querySelector('main')!.append(asker);
    const history = document.querySelector('h2')!;
    const question = open(() => {
      if (by === 'the screen') void Promise.resolve().then(() => history.focus());
    });
    asker.focus();
    question.ask(goal);
    await vi.waitFor(() => expect(asked()).toBe(true));
    document.querySelector<HTMLElement>('[data-testid="goal-delete-confirm"]')!.click();
    await vi.waitFor(() => expect(asked()).toBe(false));
    await vi.advanceTimersByTimeAsync(500);
    expect(document.activeElement).toBe(by === 'the screen' ? history : asker);
  },
);
