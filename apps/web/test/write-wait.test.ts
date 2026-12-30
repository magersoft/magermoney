import { mount, type VueWrapper } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import {
  QueryClient,
  QueryObserver,
  VueQueryPlugin,
  onlineManager,
  useMutation,
} from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import en from '../src/locales/en.json' with { type: 'json' };
import ru from '../src/locales/ru.json' with { type: 'json' };
import { useWriteWords } from '../src/app/write-words.js';
import { ApiError, NotSentError } from '../src/shared/api/client.js';
import { DeletionUnknownError, REREAD_FOR, useDeletion } from '../src/shared/api/deletion.js';
import { markReplayed } from '../src/shared/api/replayed.js';
import { reread } from '../src/shared/api/refreshed.js';
import { SavedBeforeError } from '../src/shared/api/idempotency.js';
import { SessionMutationCache } from '../src/shared/api/session-hold.js';
import { lateAnswers, tellLate } from '../src/shared/api/late-answers.js';
import { retryWhileOnline } from '../src/shared/api/offline-write.js';
import { TELL_AFTER } from '../src/shared/api/read-time.js';
import { useWriteWait, waitedLong } from '../src/shared/api/use-write-wait.js';
import {
  afterWaiting,
  isSilentWrite,
  LET_GO_AFTER,
  SilentWriteError,
  SLOW_AFTER,
} from '../src/shared/api/write-time.js';
import { forgetPreviousAccount } from '../src/shared/cache/client-caches.js';
import { useDeletionEnd } from '../src/shared/forms/use-deletion-end.js';
import { useDraft } from '../src/shared/forms/use-draft.js';
import { useWriteHold } from '../src/shared/forms/use-write-hold.js';

const { toast, closed, announce, passing } = await vi.hoisted(async () => {
  const { ref } = await import('vue');
  return {
    toast: Object.assign(vi.fn(), { dismiss: vi.fn() }),
    closed: ref(false),
    announce: vi.fn(),
    passing: vi.fn((id: unknown) => id),
  };
});
vi.mock('@magermoney/ui', () => ({
  amountsHidden: () => false,
  announce,
  untilNextSheet: passing,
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
  passing.mockClear();
});
afterEach(() => {
  for (const one of mounted.splice(0)) one.unmount();
  inSight(true);
  lateAnswers.value = [];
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
    const draft = inScope(() => useDraft('goal', { name: '' }));
    return () => void draft.send(write).catch(() => undefined);
  },
  'a sheet': (open, write) => {
    const hold = inScope(() => useWriteHold('goal', open));
    return () => void write().then(hold.take()!, () => undefined);
  },
  'a delete': (_open, write) => {
    const { remove } = inScope(() =>
      useDeletion(write, { record: 'goals', lists: [], drop: () => undefined }),
    );
    return () => void remove({ id: '1' }).catch(() => undefined);
  },
};

describe('words for a long write', () => {
  it.each(Object.keys(WAYS))(
    'come after five seconds, say more after twelve and go with the answer: %s',
    async (way) => {
      inScope(useWriteWords);
      let answer!: () => void;
      WAYS[way]!(
        () => true,
        () => new Promise((resolve) => (answer = resolve)),
      )();
      await pass(SLOW_AFTER - 1000);
      expect(toast).not.toHaveBeenCalled();
      await pass(2000);
      expect(toast).toHaveBeenCalledTimes(1);
      const [slow, first] = toast.mock.calls[0]!;
      expect(slow()).toBe(ru.pending.slow);
      expect(first.description).toBeUndefined();
      await pass(TELL_AFTER - SLOW_AFTER - 2000);
      expect(toast).toHaveBeenCalledTimes(1);
      await pass(2000);
      expect(toast).toHaveBeenCalledTimes(2);
      const [title, options] = toast.mock.calls[1]!;
      /* The same notice: one that went and came back would be read twice. */
      expect(options.id).toBe(first.id);
      expect(toast.dismiss).not.toHaveBeenCalled();
      expect(title()).toBe(ru.write.waitTitle);
      expect(options.description()).toBe(ru.write.waitBody);
      expect(options.duration).toBe(Number.POSITIVE_INFINITY);
      toast.dismiss.mockClear();
      answer();
      await pass(0);
      expect(toast.dismiss).toHaveBeenCalledWith(options.id);
      expect(toast).toHaveBeenCalledTimes(2);
    },
  );

  /** A write that has its answer while the lists it changed are still being read. */
  async function answered(before: number, way: 'press' | 'delete' = 'press') {
    qc = new QueryClient({ mutationCache: new SessionMutationCache() });
    inScope(useWriteWords);
    let answer!: () => void;
    let read!: () => void;
    const { wait, m } = inScope(() => ({
      wait: useWriteWait(),
      m: useMutation({
        mutationFn: () => new Promise<void>((resolve) => (answer = resolve)),
        onSettled: () => new Promise<void>((resolve) => (read = resolve)),
      }),
    }));
    /* A form begins its wait before the request, and a deletion right after it. */
    if (way === 'press') {
      const end = wait.begin();
      void m.mutateAsync().finally(end);
    } else void m.mutateAsync().finally(wait.begin());
    await pass(before);
    answer();
    await pass(0);
    return { wait, read: () => read() };
  }

  it.each(['press', 'delete'] as const)(
    'never say that the server has not answered a write it has: %s',
    async (way) => {
      const { read } = await answered(1000, way);
      await pass(TELL_AFTER + 1000);
      const said = toast.mock.calls.map(([title]) => title());
      expect(said).toEqual([ru.pending.slow, ru.write.readTitle]);
      expect(toast.mock.calls[1]![1].description()).toBe(ru.write.readBody);
      read();
      await pass(0);
      expect(toast.dismiss).toHaveBeenCalled();
    },
  );

  it('change as the answer comes, and speak of another write that has none', async () => {
    const { wait } = await answered(TELL_AFTER + 1000);
    const said = () => toast.mock.calls.map(([title]) => title()).slice(1);
    expect(said()).toEqual([ru.write.waitTitle, ru.write.readTitle]);
    const end = wait.begin();
    await pass(TELL_AFTER + 1000);
    expect(said()).toEqual([ru.write.waitTitle, ru.write.readTitle, ru.write.waitTitle]);
    end();
    await nextTick();
    expect(said().at(-1)).toBe(ru.write.readTitle);
  });

  it('are one for two writes, until neither is waited for', async () => {
    inScope(useWriteWords);
    const wait = inScope(() => useWriteWait());
    const first = wait.begin();
    const second = wait.begin();
    await pass(SLOW_AFTER + 1000);
    expect(toast).toHaveBeenCalledTimes(1);
    await pass(TELL_AFTER);
    expect(toast).toHaveBeenCalledTimes(2);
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
  const words = (nth = 0) => {
    const [title, options] = toast.mock.calls[nth]!;
    const said = options.description?.();
    return [title(), Array.isArray(said) ? said.join('') : said];
  };
  const why = ru.write.why;
  const no = (status: number, code = 'WHATEVER') => new ApiError(status, code, 'No');
  const savedBefore = (status: number) =>
    new SavedBeforeError(no(status, 'idempotency_key_reused'), () => undefined);

  it('is told once, and what is on the screen is read again', async () => {
    const read = vi.spyOn(qc, 'invalidateQueries');
    inScope(useWriteWords);
    tellLate({ kind: 'goal' });
    await nextTick();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(words()).toEqual(['Цель: изменения сохранены', undefined]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(lateAnswers.value).toEqual([]);
  });

  it.each([
    ['refused', { failure: no(400) }, 'Цель: изменения не сохранены', why.refused],
    [
      'refused, and why',
      { failure: no(409, 'account_archived') },
      'Цель: изменения не сохранены',
      ru.errors.accountArchived,
    ],
    [
      'broke at the server',
      { failure: no(500, 'INTERNAL') },
      'Цель: изменения не сохранены',
      why.failed,
    ],
    ['never left', { failure: new NotSentError() }, 'Цель: изменения не сохранены', why.notSent],
    ['not known', { failure: new SilentWriteError() }, 'Цель: сервер не ответил', why.unknown],
    [
      'saved by an earlier try',
      { failure: savedBefore(200) },
      'Цель: изменения сохранены',
      undefined,
    ],
    [
      'saved with other values',
      { failure: savedBefore(422) },
      'Цель: сохранено с прежними данными',
      ru.errors.idempotencyKeyReused,
    ],
    [
      'written over newer values',
      { overtook: true },
      'Цель: проверьте, что записано',
      why.overtook,
    ],
    ['deleted', { deletes: true }, 'Цель: запись удалена', undefined],
    [
      'not deleted',
      { deletes: true, failure: no(400) },
      'Цель: запись не удалена',
      why.deleteRefused,
    ],
    [
      'not deleted, broke',
      { deletes: true, failure: no(500) },
      'Цель: запись не удалена',
      why.deleteFailed,
    ],
    [
      'not known to be deleted',
      { deletes: true, failure: new DeletionUnknownError(new SilentWriteError()) },
      'Цель: сервер не ответил',
      ru.offline.deleteUnknown,
    ],
  ])('has its own words: %s', async (_what, answer, title, description) => {
    inScope(useWriteWords);
    tellLate({ kind: 'goal', ...answer });
    await nextTick();
    expect(words()).toEqual([title, description]);
  });

  it('says of a record its list does not have yet that it is saved, and once', async () => {
    const read = vi.spyOn(qc, 'invalidateQueries');
    inScope(useWriteWords);
    const answer = { id: 'b' };
    tellLate({ kind: 'budget', unlisted: ref(true), answer });
    await nextTick();
    expect(words()).toEqual(['Бюджет: запись сохранена', why.unlisted]);
    /* The list is being asked for already, or has just refused. */
    expect(read).not.toHaveBeenCalled();
    /* The form was left meanwhile, and tells how its save has ended. */
    tellLate({ kind: 'budget', answer });
    await nextTick();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.dismiss).not.toHaveBeenCalled();
    expect(words()).toEqual(['Бюджет: запись сохранена', why.unlisted]);
  });

  /* By the very answer, all the way through the form: a copy of it would be told of twice. */
  it.each([true, false])(
    'says it once of what a form has sent, the form left: %s',
    async (gone) => {
      qc.setDefaultOptions({ queries: { retry: false } });
      qc.setQueryDefaults(['budgets'], { queryFn: () => Promise.reject(new Error()) });
      qc.setQueryData(['budgets'], []);
      inScope(useWriteWords);
      const draft = inScope(() => useDraft('budget', { name: '' }));
      const budget = { id: 'b' };
      markReplayed(budget);
      let answer!: () => void;
      const answered = new Promise<void>((resolve) => (answer = resolve));
      const sent = draft.send(async () => {
        await answered;
        await reread(qc, budget, null, { answered: [['budgets']] });
        return budget;
      });
      if (gone) mounted.pop()!.unmount();
      answer();
      await pass(1);
      await sent;
      await nextTick();

      expect(toast).toHaveBeenCalledTimes(1);
      expect(words()).toEqual(['Бюджет: запись сохранена', why.unlisted]);
      if (!gone) expect(draft.taken()).toBe(false);
    },
  );

  it.each([true, false])(
    'tells of a late change of another budget next to one that is saved, its list unread: %s',
    async (unread) => {
      inScope(useWriteWords);
      const unlisted = ref(true);
      tellLate({ kind: 'budget', unlisted, answer: { id: 'b' } });
      await nextTick();
      unlisted.value = unread;
      await nextTick();

      const draft = inScope(() => useDraft('budget', { name: '' }));
      let answer!: (budget: object) => void;
      const sent = draft.send(() => new Promise<object>((resolve) => (answer = resolve)));
      mounted.pop()!.unmount();
      answer({ id: 'a' });
      await sent;
      await nextTick();

      expect(words(1)).toEqual([
        ru.write.many,
        [
          `Бюджет: запись сохранена${unread ? `. ${why.unlisted}` : ''}`,
          'Бюджет: изменения сохранены',
        ].join('\n'),
      ]);
    },
  );

  it('takes back only the promise of a list once that list is read', async () => {
    toast.mockReturnValueOnce('first').mockReturnValueOnce('second').mockReturnValueOnce('third');
    inScope(useWriteWords);
    const unlisted = ref(true);
    tellLate({ kind: 'budget', unlisted });
    await nextTick();
    expect(passing).not.toHaveBeenCalled();
    unlisted.value = false;
    await nextTick();
    expect(words()).toEqual(['Бюджет: запись сохранена', '']);
    /* The same notice, for as long as it had, or until the next sheet like any that is done. */
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.dismiss).not.toHaveBeenCalled();
    expect(passing.mock.calls).toEqual([['first']]);

    /* Told together with a refusal. */
    const other = ref(true);
    tellLate({ kind: 'goal', unlisted: other });
    tellLate({ kind: 'asset', failure: no(500) });
    await nextTick();
    const refused = `Актив: изменения не сохранены. ${why.failed}`;
    const saved = ['Бюджет: запись сохранена', 'Цель: запись сохранена'];
    expect(words(1)[1]).toBe([saved[0], `${saved[1]}. ${why.unlisted}`, refused].join('\n'));
    toast.dismiss.mockClear();
    passing.mockClear();
    other.value = false;
    await nextTick();
    expect(words(1)).toEqual([ru.write.many, [...saved, refused].join('\n')]);
    expect(toast).toHaveBeenCalledTimes(2);
    expect(toast.dismiss).not.toHaveBeenCalled();
    expect(passing).not.toHaveBeenCalled();
  });

  it('confirms behind the lock what is saved, and promises no list that has been read since', async () => {
    closed.value = true;
    inScope(useWriteWords);
    const unlisted = ref(true);
    tellLate({ kind: 'budget', unlisted });
    await nextTick();
    unlisted.value = false;
    closed.value = false;
    await nextTick();
    expect(words()).toEqual(['Бюджет: запись сохранена', undefined]);
  });

  it('names the closed month an inflow has gone into, for its result is another one now', async () => {
    inScope(useWriteWords);
    tellLate({ kind: 'inflow', closedMonth: '2026-11' });
    await nextTick();
    expect(words()).toEqual([
      'Поступление: записано в закрытый месяц',
      'Ноябрь 2026: выросли «Поступило» и «Ушло», остатки прежние.',
    ]);
  });

  it('never tells to try again what is not there any more, nor to check the data of a broken server', () => {
    for (const { write } of [ru, en]) {
      const all = Object.values(write.why).join(' ');
      expect(all).not.toMatch(/ещё раз|try again/i);
      expect(write.why.failed + write.why.deleteFailed).not.toMatch(/данные|check/i);
    }
  });

  it('is told of all that came behind the lock, in one notice', async () => {
    inScope(useWriteWords);
    closed.value = true;
    tellLate({ kind: 'expense', failure: no(400) });
    await nextTick();
    tellLate({ kind: 'goal' });
    tellLate({ kind: 'transfer', overtook: true });
    await nextTick();
    expect(toast).not.toHaveBeenCalled();
    closed.value = false;
    await nextTick();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(words()).toEqual([
      ru.write.many,
      [
        `Расход: изменения не сохранены. ${why.refused}`,
        'Цель: изменения сохранены',
        `Перевод: проверьте, что записано. ${why.overtook}`,
      ].join('\n'),
    ]);
  });

  it('is added to what is still in sight, and starts anew after that has gone', async () => {
    inScope(useWriteWords);
    toast.mockReturnValueOnce('first').mockReturnValueOnce('second');
    tellLate({ kind: 'expense', failure: no(400) });
    await nextTick();
    tellLate({ kind: 'goal' });
    await nextTick();
    expect(toast.dismiss).toHaveBeenCalledWith('first');
    expect(words(1)[1]).toContain('Расход: изменения не сохранены');
    expect(words(1)[1]).toContain('Цель: изменения сохранены');
    // The one that was replaced has nothing to say about the one in its place.
    toast.mock.calls[0]![1].onDismiss();
    toast.mock.calls[1]![1].onAutoClose();
    tellLate({ kind: 'asset' });
    await nextTick();
    expect(words(2)).toEqual(['Актив: изменения сохранены', undefined]);
  });

  it('is told of once for one record, however many of its older tries were written', async () => {
    inScope(useWriteWords);
    toast.mockReturnValueOnce('first').mockReturnValueOnce('second');
    const over = (record: string) => tellLate({ kind: 'goal', overtook: true, record });
    over('/goals/1');
    over('/goals/1');
    await nextTick();
    const line = 'Цель: проверьте, что записано';
    expect(words()).toEqual([line, why.overtook]);
    // The same while it is still in sight, and another goal is another thing to look at.
    over('/goals/1');
    over('/goals/2');
    await nextTick();
    expect(words(1)[1]).toBe([line, line].map((one) => `${one}. ${why.overtook}`).join('\n'));
  });

  it('takes the place of «nobody knows» about the same', async () => {
    inScope(useWriteWords);
    toast.mockReturnValueOnce('first');
    tellLate({ kind: 'goal', failure: new SilentWriteError() });
    await nextTick();
    tellLate({ kind: 'goal' });
    await nextTick();
    expect(words(1)).toEqual(['Цель: изменения сохранены', undefined]);
  });

  it('is told to nobody else: what waits is let go of when the account changes', async () => {
    inScope(useWriteWords);
    closed.value = true;
    tellLate({ kind: 'goal' });
    await nextTick();
    await forgetPreviousAccount();
    closed.value = false;
    await nextTick();
    expect(toast).not.toHaveBeenCalled();
  });
});

describe('a record deleted from its own screen', () => {
  /** The server says what `end` gives it, after the person was told that nobody knows. */
  async function silentDelete() {
    let end!: (answer: Response) => void;
    const silence = new SilentWriteError(new Promise((resolve) => (end = resolve)));
    const drop = vi.fn();
    const leave = vi.fn();
    const takeBack = vi.fn();
    const failed = vi.fn(() => takeBack);
    const deletion = inScope(() => {
      const { remove } = useDeletion(() => Promise.reject(silence), {
        record: 'goals',
        lists: [],
        drop,
      });
      const run = useDeletionEnd('goal', leave);
      return () => run(() => remove({ id: '1' }), { failed });
    });
    await deletion();
    expect(failed).toHaveBeenCalledWith(expect.any(DeletionUnknownError));
    expect(leave).not.toHaveBeenCalled();
    return { end, drop, leave, takeBack };
  }

  it.each([[200], [404]])('closes when the answer comes late: %i', async (status) => {
    const { end, drop, leave, takeBack } = await silentDelete();
    end(new Response(null, { status }));
    await pass(0);
    expect(drop).toHaveBeenCalledWith(qc, '1');
    expect(leave).toHaveBeenCalledTimes(1);
    expect(takeBack).toHaveBeenCalledTimes(1);
  });

  it('stays when it was refused, and no longer says that nobody knows', async () => {
    const { end, drop, leave, takeBack } = await silentDelete();
    end(new Response(null, { status: 409 }));
    await pass(0);
    expect(drop).not.toHaveBeenCalled();
    expect(leave).not.toHaveBeenCalled();
    expect(takeBack).toHaveBeenCalledTimes(1);
  });

  it('takes back what was said of one press at the next', async () => {
    const takeBack = vi.fn();
    const run = inScope(() => useDeletionEnd('goal', () => undefined));
    await run(() => Promise.reject(new DeletionUnknownError(new TypeError('lost'))), {
      failed: () => takeBack,
    });
    expect(takeBack).not.toHaveBeenCalled();
    await run(() => Promise.resolve(), { failed: () => takeBack });
    expect(takeBack).toHaveBeenCalledTimes(1);
  });

  it('takes nobody anywhere who has left it', async () => {
    const { end, leave } = await silentDelete();
    mounted.pop()!.unmount();
    end(new Response(null, { status: 200 }));
    await pass(0);
    expect(leave).not.toHaveBeenCalled();
  });

  it.each([
    ['deleted', undefined],
    ['refused', new ApiError(409, 'WHATEVER', 'No')],
  ])('left before the answer, it is told by the app: %s', async (_what, failure) => {
    const leave = vi.fn();
    const failed = vi.fn();
    let end!: () => void;
    const run = inScope(() => useDeletionEnd('goal', leave));
    const sent = run(
      () => new Promise<void>((yes, no) => (end = () => (failure ? no(failure) : yes()))),
      { failed },
    );
    mounted.pop()!.unmount();
    end();
    await sent;
    expect(lateAnswers.value).toEqual([{ kind: 'goal', deletes: true, failure }]);
    expect(leave).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
  });
});

describe('a sheet closed before its write failed', () => {
  const press = () => {
    const open = ref(true);
    const hold = inScope(() => useWriteHold('expense', () => open.value));
    return { open, hold, letGo: hold.take()! };
  };
  const failure = new ApiError(400, 'WHATEVER', 'No');

  it('leaves it to the app to say so', () => {
    const { open, hold } = press();
    open.value = false;
    expect(hold.leftWith(failure)).toBe(true);
    expect(lateAnswers.value).toEqual([{ kind: 'expense', deletes: false, failure }]);
  });

  it('does so when it is open for another record by then', () => {
    const { hold } = press();
    hold.opened();
    expect(hold.leftWith(failure)).toBe(true);
  });

  it('says it itself while it is there', () => {
    const { hold } = press();
    expect(hold.leftWith(failure)).toBe(false);
    expect(lateAnswers.value).toEqual([]);
  });

  it('is not waited for once it is written', async () => {
    const { hold } = press();
    await pass(TELL_AFTER + 1000);
    expect(waitedLong.value).toBe(true);
    hold.done();
    expect(waitedLong.value).toBe(false);
  });
});

describe('a form left before the answer', () => {
  /** Left while it is sending; `end` answers. */
  function left() {
    const draft = inScope(() => useDraft('goal', { name: '' }));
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
    expect(lateAnswers.value).toEqual([{ kind: 'goal', deletes: false, failure: why }]);
    lateAnswers.value = [];
    const written = left();
    written.end.resolve();
    await written.sent;
    expect(lateAnswers.value).toEqual([{ kind: 'goal', deletes: false, failure: undefined }]);
  });

  it('has nothing told of a write kept on the device', async () => {
    const { end, sent } = left();
    end.resolve('parked');
    await sent;
    expect(lateAnswers.value).toEqual([]);
  });

  it('has nothing told to whoever is here after an account change', async () => {
    const { end, sent } = left();
    await forgetPreviousAccount();
    end.resolve();
    await sent;
    expect(lateAnswers.value).toEqual([]);
  });

  it('leaves it to the sheet when it is one', async () => {
    const open = ref(true);
    const draft = inScope(() => useDraft('expense', { name: '' }, [], () => open.value));
    let end!: () => void;
    const sent = draft.send(() => new Promise<void>((resolve) => (end = resolve)));
    await pass(TELL_AFTER + 1000);
    expect(waitedLong.value).toBe(true);
    open.value = false;
    expect(waitedLong.value).toBe(false);
    mounted.pop()!.unmount();
    end();
    await sent;
    expect(lateAnswers.value).toEqual([]);
  });

  it('says nothing of a form that is still there', async () => {
    const draft = inScope(() => useDraft('goal', { name: '' }));
    await draft.send(async () => undefined);
    expect(lateAnswers.value).toEqual([]);
  });
});

it('a write the server was silent about is not sent again by itself', () => {
  expect(retryWhileOnline(0, new SilentWriteError())).toBe(false);
  expect(retryWhileOnline(0, new TypeError('Failed to fetch'))).toBe(true);
});

it('is told of at five and at twelve seconds and let go of at forty-five: before Safari drops it at sixty', () => {
  expect([SLOW_AFTER, TELL_AFTER, LET_GO_AFTER]).toEqual([5_000, 12_000, 45_000]);
});

it('knows a silence inside a delete nobody knows the end of', () => {
  expect(isSilentWrite(new DeletionUnknownError(new SilentWriteError()))).toBe(true);
  expect(isSilentWrite(new DeletionUnknownError(new TypeError('Failed to fetch')))).toBe(false);
});

describe('a delete whose lists do not come again', () => {
  /** On screen, and silent from the second reading on. */
  function silentList(key: string) {
    let reads = 0;
    const list = new QueryObserver(qc, {
      queryKey: [key],
      queryFn: () => (++reads === 1 ? ['a'] : new Promise<string[]>(() => undefined)),
    });
    onTestFinished(list.subscribe(() => undefined));
  }

  it.each([
    ['done', () => Promise.resolve()],
    ['refused', () => Promise.reject(new ApiError(409, 'record_changed', ''))],
  ])('tells how it ended without them: %s', async (ending, send) => {
    inScope(useWriteWords);
    silentList('goals');
    silentList('accounts');
    await pass(0);
    const { remove } = inScope(() =>
      useDeletion(send, {
        record: 'goals',
        lists: [['goals'], ['accounts']],
        drop: () => undefined,
      }),
    );
    let told = '';
    void remove({ id: '1' }).then(
      () => (told = 'done'),
      () => (told = 'refused'),
    );
    await pass(1000);
    /* A moment for them: what is said next is worded by what they are now. */
    expect(told).toBe('');
    await pass(REREAD_FOR);
    expect(told).toBe(ending);
    await pass(TELL_AFTER);
    expect(toast).not.toHaveBeenCalled();
  });

  it('does not wait for the list the record is off already', async () => {
    silentList('budgets');
    await pass(0);
    const { remove } = inScope(() =>
      useDeletion(() => Promise.resolve(), {
        record: 'budgets',
        lists: [['budgets']],
        drop: () => undefined,
      }),
    );
    let told = false;
    void remove({ id: '1' }).then(() => (told = true));
    await pass(1);
    expect(told).toBe(true);
  });
});
