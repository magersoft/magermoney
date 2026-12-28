import { mount, type VueWrapper } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../src/locales/en.json' with { type: 'json' };
import ru from '../src/locales/ru.json' with { type: 'json' };
import { useWriteWords } from '../src/app/write-words.js';
import { ApiError } from '../src/shared/api/client.js';
import { useDeletion } from '../src/shared/api/deletion.js';
import { SavedBeforeError } from '../src/shared/api/idempotency.js';
import { lateAnswer } from '../src/shared/api/late-answers.js';
import { retryWhileOnline } from '../src/shared/api/offline-write.js';
import { TELL_AFTER } from '../src/shared/api/read-time.js';
import { useWriteWait, waitedLong } from '../src/shared/api/use-write-wait.js';
import { afterWaiting, LET_GO_AFTER, SilentWriteError } from '../src/shared/api/write-time.js';
import { forgetPreviousAccount } from '../src/shared/cache/client-caches.js';
import { useDraft } from '../src/shared/forms/use-draft.js';
import { useWriteHold } from '../src/shared/forms/use-write-hold.js';

const { toast, closed } = await vi.hoisted(async () => {
  const { ref } = await import('vue');
  return {
    toast: Object.assign(vi.fn(), { dismiss: vi.fn() }),
    closed: ref(false),
  };
});
vi.mock('@magermoney/ui', () => ({
  amountsHidden: () => false,
  untilNextSheet: (id: unknown) => id,
  useToast: () => ({ toast }),
}));
vi.mock('../src/shared/privacy/index.js', () => ({ usePrivacy: () => ({ closed }) }));

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const mounted: VueWrapper[] = [];
let qc: QueryClient;
function inScope<T>(setup: () => T): T {
  let made!: T;
  mounted.push(
    mount(
      {
        setup() {
          made = setup();
          return () => null;
        },
      },
      {
        global: {
          plugins: [
            [VueQueryPlugin, { queryClient: qc }],
            createI18n({ legacy: false, locale: 'ru', messages: { ru, en } }),
          ],
        },
      },
    ),
  );
  return made;
}
const inSight = (seen: boolean) =>
  Object.defineProperty(document, 'hidden', { configurable: true, value: !seen });

beforeEach(() => {
  vi.useFakeTimers();
  qc = new QueryClient();
  closed.value = false;
  toast.mockClear();
  toast.dismiss.mockClear();
});
afterEach(() => {
  for (const one of mounted.splice(0)) one.unmount();
  inSight(true);
  lateAnswer.value = undefined;
  vi.useRealTimers();
  onlineManager.setOnline(true);
});

describe('a wait somebody looks at', () => {
  it('ends once, at its time, unless it is called off', async () => {
    const call = vi.fn();
    const off = vi.fn();
    afterWaiting(5000, call);
    afterWaiting(5000, off)();
    await pass(4500);
    expect(call).not.toHaveBeenCalled();
    await pass(20_000);
    expect(call).toHaveBeenCalledTimes(1);
    expect(off).not.toHaveBeenCalled();
  });

  it('does not count a page out of sight', async () => {
    const call = vi.fn();
    afterWaiting(5000, call);
    await pass(3000);
    inSight(false);
    await pass(60_000);
    inSight(true);
    await pass(1500);
    expect(call).not.toHaveBeenCalled();
    await pass(1000);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('does not count a device asleep, nor a clock put back', async () => {
    const call = vi.fn();
    afterWaiting(5000, call);
    await pass(1000);
    vi.setSystemTime(Date.now() + 3_600_000);
    await pass(1000);
    vi.setSystemTime(Date.now() - 7_200_000);
    await pass(1500);
    expect(call).not.toHaveBeenCalled();
    await pass(2000);
    expect(call).toHaveBeenCalledTimes(1);
  });
});

/** Each way a form of the app writes. Returns what the server says in the end. */
const WAYS: Record<string, (open: () => boolean, write: () => Promise<void>) => () => void> = {
  'a form': (_open, write) => {
    const draft = inScope(() => useDraft({ name: '' }));
    return () => void draft.send(write).catch(() => undefined);
  },
  'a sheet': (open, write) => {
    const hold = inScope(() => useWriteHold(open));
    return () => void write().then(hold.take()!, () => undefined);
  },
  'a delete': (_open, write) => {
    const { remove } = inScope(() => useDeletion(write, { lists: [], drop: () => undefined }));
    return () => void remove('1').catch(() => undefined);
  },
};

describe('words for a long write', () => {
  it.each(Object.keys(WAYS))(
    'come after twelve seconds and go with the answer: %s',
    async (way) => {
      inScope(useWriteWords);
      let answer!: () => void;
      WAYS[way]!(
        () => true,
        () => new Promise((resolve) => (answer = resolve)),
      )();
      await pass(TELL_AFTER - 1000);
      expect(toast).not.toHaveBeenCalled();
      await pass(2000);
      expect(toast).toHaveBeenCalledTimes(1);
      const [title, options] = toast.mock.calls[0]!;
      expect(title()).toBe(ru.write.waitTitle);
      expect(options.description()).toBe(ru.write.waitBody);
      expect(options.duration).toBe(Number.POSITIVE_INFINITY);
      toast.dismiss.mockClear();
      answer();
      await pass(0);
      expect(toast.dismiss).toHaveBeenCalledWith(options.id);
      expect(toast).toHaveBeenCalledTimes(1);
    },
  );

  it('are one for two writes, until neither is waited for', async () => {
    inScope(useWriteWords);
    const wait = inScope(() => useWriteWait());
    const first = wait.begin();
    const second = wait.begin();
    await pass(TELL_AFTER + 1000);
    expect(toast).toHaveBeenCalledTimes(1);
    first();
    expect(waitedLong.value).toBe(true);
    second();
    expect(waitedLong.value).toBe(false);
  });

  it('go when the sheet closes, and do not come if it closed before', async () => {
    const open = ref(true);
    const wait = inScope(() => useWriteWait(() => open.value));
    wait.begin();
    await pass(TELL_AFTER + 1000);
    expect(waitedLong.value).toBe(true);
    open.value = false;
    expect(waitedLong.value).toBe(false);
    open.value = true;
    wait.begin();
    open.value = false;
    await pass(TELL_AFTER * 2);
    expect(waitedLong.value).toBe(false);
  });

  it('go with the screen', async () => {
    inScope(() => useWriteWait()).begin();
    await pass(TELL_AFTER + 1000);
    expect(waitedLong.value).toBe(true);
    mounted.pop()!.unmount();
    expect(waitedLong.value).toBe(false);
  });

  it('are not said behind the lock, and are once it is open', async () => {
    inScope(useWriteWords);
    closed.value = true;
    inScope(() => useWriteWait()).begin();
    await pass(TELL_AFTER + 1000);
    expect(toast).not.toHaveBeenCalled();
    closed.value = false;
    await nextTick();
    expect(toast).toHaveBeenCalledTimes(1);
    closed.value = true;
    await nextTick();
    expect(toast.dismiss).toHaveBeenCalled();
  });
});

describe('how a write ended after its form was let go of', () => {
  it('is told once, and what is on the screen is read again', async () => {
    const read = vi.spyOn(qc, 'invalidateQueries');
    inScope(useWriteWords);
    lateAnswer.value = { failure: undefined };
    await nextTick();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0]![0]()).toBe(ru.write.lateSaved);
    expect(read).toHaveBeenCalledTimes(1);
    expect(lateAnswer.value).toBeUndefined();
  });

  it('is told with the reason when it was refused', async () => {
    inScope(useWriteWords);
    lateAnswer.value = { failure: new ApiError(400, 'WHATEVER', 'No') };
    await nextTick();
    const [title, options] = toast.mock.calls[0]!;
    expect(title()).toBe(ru.write.lateRefused);
    expect(options.description()).toBe(ru.write.refused);
  });

  it.each([
    [200, 'the same', ru.write.lateSaved],
    [422, 'other values', ru.errors.idempotencyKeyReused],
  ])(
    'is not called unsaved when an earlier try has saved it (%i, %s)',
    async (status, _what, words) => {
      inScope(useWriteWords);
      const refusal = new ApiError(status, 'idempotency_key_reused', 'Saved');
      lateAnswer.value = { failure: new SavedBeforeError(refusal, () => undefined) };
      await nextTick();
      const [title, options] = toast.mock.calls[0]!;
      expect(title()).toBe(words);
      expect(options.description).toBeUndefined();
    },
  );

  it('is not called a refusal while nobody knows', async () => {
    inScope(useWriteWords);
    lateAnswer.value = { failure: new SilentWriteError() };
    await nextTick();
    const [title, options] = toast.mock.calls[0]!;
    expect(title()).toBe(ru.offline.unanswered);
    expect(options.description).toBeUndefined();
  });

  it('waits behind the lock', async () => {
    inScope(useWriteWords);
    closed.value = true;
    lateAnswer.value = { failure: undefined };
    await nextTick();
    expect(toast).not.toHaveBeenCalled();
    closed.value = false;
    await nextTick();
    expect(toast).toHaveBeenCalledTimes(1);
  });
});

describe('a form left before the answer', () => {
  /** Left while it is sending; `end` answers. */
  function left() {
    const draft = inScope(() => useDraft({ name: '' }));
    let end!: { resolve: (value?: unknown) => void; reject: (error: Error) => void };
    const sent = draft
      .send(() => new Promise<unknown>((resolve, reject) => (end = { resolve, reject })))
      .catch(() => undefined);
    mounted.pop()!.unmount();
    return { end, sent };
  }

  it('has its outcome told by the app', async () => {
    const refused = left();
    const why = new ApiError(400, 'WHATEVER', 'No');
    refused.end.reject(why);
    await refused.sent;
    expect(lateAnswer.value).toEqual({ failure: why });
    const written = left();
    written.end.resolve();
    await written.sent;
    expect(lateAnswer.value).toEqual({ failure: undefined });
  });

  it('has nothing told of a write kept on the device', async () => {
    const { end, sent } = left();
    end.resolve('parked');
    await sent;
    expect(lateAnswer.value).toBeUndefined();
  });

  it('has nothing told to whoever is here after an account change', async () => {
    const { end, sent } = left();
    await forgetPreviousAccount();
    end.resolve();
    await sent;
    expect(lateAnswer.value).toBeUndefined();
  });

  it('leaves it to the sheet when it is one', async () => {
    const open = ref(true);
    const draft = inScope(() => useDraft({ name: '' }, [], () => open.value));
    let end!: () => void;
    const sent = draft.send(() => new Promise<void>((resolve) => (end = resolve)));
    await pass(TELL_AFTER + 1000);
    expect(waitedLong.value).toBe(true);
    open.value = false;
    expect(waitedLong.value).toBe(false);
    mounted.pop()!.unmount();
    end();
    await sent;
    expect(lateAnswer.value).toBeUndefined();
  });

  it('says nothing of a form that is still there', async () => {
    const draft = inScope(() => useDraft({ name: '' }));
    await draft.send(async () => undefined);
    expect(lateAnswer.value).toBeUndefined();
  });
});

it('a write the server was silent about is not sent again by itself', () => {
  expect(retryWhileOnline(0, new SilentWriteError())).toBe(false);
  expect(retryWhileOnline(0, new TypeError('Failed to fetch'))).toBe(true);
});

it('says that there is no answer well before its form is let go of', () => {
  expect(LET_GO_AFTER).toBeGreaterThan(TELL_AFTER * 2);
});
