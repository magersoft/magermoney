import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { ApiError } from '../src/shared/api/client.js';
import { RecordChangedError } from '../src/shared/api/edits.js';
import ChangedElsewhere from '../src/shared/forms/ChangedElsewhere.vue';
import { WAIT_LIMIT_MS } from '../src/shared/layout/start-wait.js';
import ru from '../src/locales/ru.json';

/**
 * The question is a file of its own (ADR 0031), and a file may not come. Nothing was
 * saved then either, and the person has to hear of it.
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
const WORDS = 'Не сохранено: запись уже изменили в другом месте.';
const refusal = () =>
  new RecordChangedError(
    new ApiError(409, 'record_changed', ''),
    { name: 'Second' },
    { mine: { name: 'First' }, rest: {}, fields: ['name'], again: [] },
  );
const asked = () => document.querySelector('[data-testid="changed-elsewhere"]') !== null;
const refused = () =>
  mount(ChangedElsewhere, {
    props: { failure: refusal() },
    global: { plugins: [i18n] },
    attachTo: document.body,
  });

enableAutoUnmount(afterEach);
beforeEach(() => {
  toast.mockClear();
  fetchFile.mockReset();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => vi.useRealTimers());

it('says that nothing was saved when the question does not come, and asks at the next press', async () => {
  fetchFile.mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module: x'));
  const wrapper = refused();
  await flushPromises();
  expect(toast.mock.calls.map(([words]) => words())).toEqual([WORDS]);
  expect(asked()).toBe(false);

  fetchFile.mockImplementationOnce((load) => load());
  await wrapper.setProps({ failure: refusal() });
  await vi.waitFor(() => expect(asked()).toBe(true));
  expect(toast).toHaveBeenCalledTimes(1);
});

it('says so of a question that keeps silent, and asks all the same once it is here', async () => {
  let come = () => {};
  fetchFile.mockImplementationOnce(
    (load) => new Promise((resolve) => (come = () => resolve(load()))),
  );
  refused();
  await flushPromises();
  expect(toast).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(WAIT_LIMIT_MS);
  expect(toast.mock.calls.map(([words]) => words())).toEqual([WORDS]);
  come();
  await vi.waitFor(() => expect(asked()).toBe(true));
});
