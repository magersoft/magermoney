import { beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createI18n } from 'vue-i18n';
import { bindAmountPrivacy } from '@magermoney/ui';
import { leaks } from '@magermoney/ui/test/leaks';
import ru from '../src/locales/ru.json';
import { API_KEY } from '../src/shared/api/use-api.js';
import { waitedLong } from '../src/shared/api/use-write-wait.js';
import { defaultQueryOptions } from '../src/app/query.js';
import { toLocalInput } from '../src/shared/dates/format.js';
import RecordBalanceSheet from '../src/modules/accounts/ui/RecordBalanceSheet.vue';
import { said } from './fixtures/toasts.js';
import { typedBody } from './fixtures/typed-body.js';

/**
 * `vue-sonner` isn't a direct dependency of `apps/web` (only of
 * `@magermoney/ui`, which re-exports its `toast` through `useToast`), so it
 * can't be mocked directly — stub `useToast` on the package instead and keep
 * every other export real.
 */
const { toast } = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const acc = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Alfa',
  bank: 'Alfa',
  country: 'RU',
  currency: 'RUB',
  kind: 'cash',
  cardType: null,
  isSpending: false,
  isPinned: false,
  cardLast4: null,
  cardNetwork: null,
  cardTier: null,
  cardExpires: null,
  colorway: null,
  note: null,
  sortOrder: 0,
  archivedAt: null,
  goalId: null,
  balance: '10',
  balanceRecordedAt: null,
};
const entry = {
  id: '22222222-2222-4222-8222-222222222222',
  accountId: acc.id,
  amount: '10',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual' as const,
  transferId: null,
  inflowId: null,
  note: null as string | null,
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const errorJson = (code: string, message: string, status: number) =>
  json({ code, message }, status);

type Fetch = (path: string, init?: RequestInit) => Promise<Response>;
const currencies = () =>
  json([
    {
      code: 'RUB',
      kind: 'fiat',
      scale: 2,
      symbol: null,
      nameRu: null,
      nameEn: null,
      icon: null,
      rateSource: 'open-er-api',
    },
  ]);
const created = (amount: string) => json({ ...entry, amount }, 201);
/** Everything the sheet reads, plus whatever a test wants to answer to a write. */
const api = (write?: (init: RequestInit) => Response | Promise<Response>): Fetch =>
  vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/me/currencies') return currencies();
    if (init?.method && init.method !== 'GET' && write) return write(init);
    return json([acc]);
  });

const body = () => new DOMWrapper(document.body);
const amountInput = () => body().get('[data-slot="quick-action-amount"] input');
const dateInput = () => body().get('[data-testid="balance-recorded-at"] input');
const confirm = () => body().get('[data-slot="quick-action-confirm"]');
const dialog = () => body().find('[data-slot="alert-dialog-content"]');
const panel = () => body().get<HTMLElement>('[data-slot="quick-action-sheet"]').element;
/** Where the sheet's arrival ends: fully opaque, at rest on the bottom edge. */
const settled = { opacity: '1', transform: 'translateY(0px)' };
const drawn = () => ({ opacity: panel().style.opacity, transform: panel().style.transform });
const deletes = (fetch: Fetch) =>
  vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'DELETE');
/** "Удалить запись", then the dialog's own "Удалить": the one way an entry goes. */
async function deleteConfirmed() {
  await body().get('[data-testid="balance-delete"]').trigger('click');
  await vi.dynamicImportSettled();
  await flushPromises();
  await body().get('[data-testid="balance-delete-confirm"]').trigger('click');
  await flushPromises();
}

interface Draft {
  amount: string;
  recordedAt?: string;
  note?: string | null;
}
function mountSheet(
  fetch: Fetch,
  props: { entry?: typeof entry; draft?: Draft; closing?: boolean } = { entry },
) {
  return mount(RecordBalanceSheet, {
    props: { accountId: acc.id, open: true, ...props },
    global: {
      plugins: [
        [
          VueQueryPlugin,
          {
            queryClient: new QueryClient({
              defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
            }),
          },
        ],
        ...('closing' in props
          ? [
              createRouter({
                history: createMemoryHistory(),
                routes: [{ path: '/', component: { render: () => null } }],
              }),
            ]
          : []),
        createI18n({ legacy: false, locale: 'ru', messages: { ru } }),
      ],
      provide: { [API_KEY as unknown as string]: { fetch } },
    },
    attachTo: document.body,
  });
}

describe('RecordBalanceSheet', () => {
  /**
   * The same sheet as the expense, the transfer and the inflow: the amount is
   * the first and largest thing, the account's currency stands beside it, and
   * what the account held before is right under it, with the change it makes.
   */
  it('names the account, shows what it held and how far the typed amount moves it', async () => {
    const w = mountSheet(api(), {});
    await flushPromises();
    const sheet = body().get('[data-slot="quick-action-sheet"]');
    expect(sheet.attributes('data-testid')).toBe('balance-form');
    expect(sheet.text()).toContain('Обновить остаток');
    expect(sheet.text()).toContain('Alfa');
    expect(body().get('[data-slot="quick-action-amount"] label').text()).toContain('RUB');
    /* The account is the button's that opened the sheet: nothing to choose here. */
    expect(body().find('[data-testid="balance-account-list"]').exists()).toBe(false);
    expect(body().get('[data-testid="balance-before"]').text()).toContain('10,00');
    expect(body().find('[data-testid="balance-change"]').exists()).toBe(false);

    await amountInput().setValue('12,5');
    expect(body().get('[data-testid="balance-change"]').text()).toMatch(/^\+₽\s2,50$/);
    await amountInput().setValue('7');
    expect(body().get('[data-testid="balance-change"]').text()).toMatch(/^−₽\s3,00$/);
    w.unmount();
  });

  /* On an account's own screen the sheet is kept between two openings: the second has pressed nothing yet. */
  it('opens again with nothing marked and nothing typed', async () => {
    const w = mountSheet(api(), {});
    await flushPromises();
    await dateInput().setValue('2999-01-01T10:00');
    await confirm().trigger('click');
    await flushPromises();
    expect(body().findAll('[data-slot="field-row-error"]')).toHaveLength(2);
    await w.setProps({ open: false });
    await w.setProps({ open: true });
    await flushPromises();
    expect(body().findAll('[data-slot="field-row-error"]')).toHaveLength(0);
    expect(body().findAll('[aria-invalid="true"]')).toHaveLength(0);
    w.unmount();
  });

  it('posts the parsed amount for the account and closes', async () => {
    const fetch = api(() => created('1250.5'));
    const w = mountSheet(fetch, {});
    await flushPromises();
    await amountInput().setValue('1 250,5');
    await confirm().trigger('click');
    await flushPromises();
    const post = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'POST');
    expect(post?.[0]).toBe(`/accounts/${acc.id}/balances`);
    const postBody = typedBody(post?.[1]?.body);
    expect(postBody).toMatchObject({ amount: '1250.5' });
    // The date field was never touched: the server should stamp the real
    // "now" rather than receive the coarse (minute-precision) default value.
    expect(postBody).not.toHaveProperty('recordedAt');
    expect(w.emitted('update:open')?.at(-1)).toEqual([false]);
    w.unmount();
  });

  it('sends recordedAt only once the date field has been edited', async () => {
    const fetch = api(() => created('1250.5'));
    const w = mountSheet(fetch, {});
    await flushPromises();
    await amountInput().setValue('1 250,5');
    await dateInput().setValue('2026-09-01T10:00');
    await confirm().trigger('click');
    await flushPromises();
    const post = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'POST');
    const postBody = typedBody(post?.[1]?.body);
    expect(postBody).toHaveProperty('recordedAt');
    w.unmount();
  });

  it('says at the date field that a future date will not do, and does not send it', async () => {
    const fetch = api(() => created('12'));
    const w = mountSheet(fetch, {});
    await flushPromises();
    await amountInput().setValue('12');
    await dateInput().setValue('2999-01-01T10:00');
    const field = body().get('[data-testid="balance-recorded-at"]');
    expect(field.get('[data-slot="field-row-error"]').text()).toBe(ru.errors.recordedInFuture);
    await confirm().trigger('click');
    await flushPromises();
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    w.unmount();
  });

  it('edits the note without sending the legacy balance', async () => {
    const fetch = api(() => json(entry));
    const w = mountSheet(fetch, { entry: { ...entry, amount: '12.3456' } });
    try {
      await flushPromises();
      await body().get('[data-testid="balance-note"] input').setValue('Updated');
      await confirm().trigger('click');
      await flushPromises();
      const patch = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'PATCH');
      expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ note: 'Updated' });
    } finally {
      w.unmount();
    }
  });

  it('edits the latest entry in the same sheet, with a way to delete it', async () => {
    const w = mountSheet(api());
    await flushPromises();
    const sheet = body().get('[data-slot="quick-action-sheet"]');
    expect(sheet.text()).toContain('Изменить запись');
    expect((amountInput().element as HTMLInputElement).value).toBe('10');
    expect(body().find('[data-testid="balance-delete"]').exists()).toBe(true);
    w.unmount();
  });

  /**
   * A deleted entry does not come back, and the account's balance falls back to
   * the entry before it: one stray tap changes capital. So the button only asks.
   */
  it('asks before deleting the entry and sends nothing on the first tap', async () => {
    const fetch = api(() => new Response(null, { status: 204 }));
    const w = mountSheet(fetch);
    await flushPromises();
    expect(dialog().exists()).toBe(false);

    await body().get('[data-testid="balance-delete"]').trigger('click');
    await vi.dynamicImportSettled();
    await flushPromises();

    expect(dialog().exists()).toBe(true);
    expect(dialog().attributes('role')).toBe('alertdialog');
    expect(dialog().text()).toContain(ru.accounts.balance.deleteTitle);
    expect(dialog().text()).toContain(ru.accounts.balance.deleteBody);
    expect(deletes(fetch)).toEqual([]);
    w.unmount();
  });

  /*
   * Kept means visible and usable, not merely present in the document: the
   * sheet once stayed mounted after «Отмена» but drawn at its first frame,
   * transparent and 24px down, over a dimmed screen with nothing to tap.
   */
  it('keeps the entry and the sheet when the deletion is cancelled', async () => {
    const fetch = api(() => new Response(null, { status: 204 }));
    const w = mountSheet(fetch);
    await flushPromises();
    await vi.waitFor(() => expect(drawn()).toEqual(settled));
    await body().get('[data-testid="balance-delete"]').trigger('click');
    await vi.dynamicImportSettled();
    await flushPromises();
    // The cancel is only proof of anything if the question was actually asked.
    expect(dialog().exists()).toBe(true);

    await body().get('[data-testid="balance-delete-cancel"]').trigger('click');
    await flushPromises();

    expect(dialog().exists()).toBe(false);
    expect(deletes(fetch)).toEqual([]);
    expect(w.emitted('update:open')).toBeFalsy();
    await vi.waitFor(() => expect(panel().style.pointerEvents).toBe('auto'));
    expect(drawn()).toEqual(settled);
    w.unmount();
  });

  it('deletes the entry once confirmed and closes the sheet', async () => {
    const fetch = api(() => new Response(null, { status: 204 }));
    const w = mountSheet(fetch);
    await flushPromises();
    await deleteConfirmed();

    expect(deletes(fetch).map(([path]) => path)).toEqual([`/balances/${entry.id}`]);
    expect(w.emitted('update:open')?.at(-1)).toEqual([false]);
    w.unmount();
  });

  it('is not closed by a late answer about the entry before, once it is open for another', async () => {
    let answer!: (said: Response) => void;
    const w = mountSheet(api(() => new Promise<Response>((resolve) => (answer = resolve))));
    await flushPromises();
    await deleteConfirmed();
    await w.setProps({ open: false });
    await w.setProps({ open: true, entry: { ...entry, id: acc.id } });
    await flushPromises();
    answer(new Response(null, { status: 204 }));
    await flushPromises();
    expect(w.emitted('update:open')).toBeFalsy();
    w.unmount();
  });

  it('is told of as a long wait while an entry is being deleted', async () => {
    const w = mountSheet(api(() => new Promise<Response>(() => undefined)));
    await flushPromises();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    await deleteConfirmed();
    vi.advanceTimersByTime(11_000);
    expect(waitedLong.value).toBe(false);
    vi.advanceTimersByTime(2000);
    expect(waitedLong.value).toBe(true);
    vi.useRealTimers();
    w.unmount();
  });

  it('reports a plain failure when deleting the entry errors', async () => {
    toast.mockClear();
    const w = mountSheet(api(() => errorJson('INTERNAL_ERROR', 'Something went wrong', 500)));
    await flushPromises();
    await deleteConfirmed();

    expect(said(toast)).toContain('Не удалось удалить. Попробуйте ещё раз.');
    expect(w.emitted('update:open')).toBeFalsy();
    w.unmount();
  });

  it('leaves the words that nobody knows long enough to be read', async () => {
    toast.mockClear();
    const w = mountSheet(api(() => new Response('', { status: 504 })));
    await flushPromises();
    await deleteConfirmed();

    await vi.waitFor(() => expect(said(toast)).toEqual([ru.offline.deleteUnknown]), {
      timeout: 12_000,
    });
    expect(toast.mock.calls[0]![1]).toEqual({ duration: 10_000 });
    w.unmount();
  }, 15_000);

  it('offers a new balance when the entry is no longer the newest one, and keeps what was typed', async () => {
    toast.mockClear();
    const posted: unknown[] = [];
    const w = mountSheet(
      api((init) => {
        if (init.method === 'DELETE') return errorJson('entry_not_latest', 'Not latest', 409);
        posted.push(typedBody(init.body));
        return created('12');
      }),
    );
    await flushPromises();
    await amountInput().setValue('12');
    await deleteConfirmed();

    expect(body().get('[data-testid="balance-refused"]').text()).toBe(ru.errors.entryNotLatest);
    expect(body().find('[data-testid="balance-delete"]').exists()).toBe(false);
    expect(toast).not.toHaveBeenCalled();
    expect(w.emitted('update:open')).toBeFalsy();

    const instead = body().get('[data-testid="balance-instead"]');
    expect(instead.text()).toBe('Записать новый остаток');
    expect(document.activeElement).toBe(instead.element);
    await instead.trigger('click');
    await flushPromises();
    expect(body().get('[data-slot="quick-action-title"]').text()).toBe(ru.accounts.balance.title);
    expect((amountInput().element as HTMLInputElement).value).toBe('12');
    expect(body().find('[data-testid="balance-refused"]').exists()).toBe(false);
    await confirm().trigger('click');
    await flushPromises();
    expect(posted).toEqual([{ amount: '12', note: null }]);
    w.unmount();
  });

  it('offers a new balance when a correction came too late', async () => {
    toast.mockClear();
    const w = mountSheet(api(() => errorJson('entry_not_latest', 'Not latest', 409)));
    await flushPromises();
    await amountInput().setValue('12');
    await confirm().trigger('click');
    await flushPromises();
    expect(body().get('[data-testid="balance-instead"]').text()).toBe('Записать новый остаток');
    expect(toast).not.toHaveBeenCalled();
    w.unmount();
  });

  it('is the correction again when it is opened for another entry', async () => {
    const w = mountSheet(api(() => errorJson('entry_not_latest', 'Not latest', 409)));
    await flushPromises();
    await deleteConfirmed();
    await body().get('[data-testid="balance-instead"]').trigger('click');
    await w.setProps({ open: false });
    await w.setProps({ open: true });
    await flushPromises();
    expect(body().get('[data-slot="quick-action-title"]').text()).toBe(
      ru.accounts.balance.editTitle,
    );
    w.unmount();
  });

  it('does not delete a balance Spends go by: says why and leads to its amount', async () => {
    toast.mockClear();
    const w = mountSheet(api(() => errorJson('balance_has_spends', 'Spends changed', 409)));
    await flushPromises();
    await deleteConfirmed();

    expect(body().get('[data-testid="balance-refused"]').text()).toBe(ru.errors.balanceHasSpends);
    expect(toast).not.toHaveBeenCalled();
    const instead = body().get('[data-testid="balance-instead"]');
    expect(instead.text()).toBe('Исправить сумму');
    await instead.trigger('click');
    await flushPromises();
    /* Still the same entry, with the cursor in its amount. */
    expect(body().get('[data-slot="quick-action-title"]').text()).toBe(
      ru.accounts.balance.editTitle,
    );
    expect(document.activeElement).toBe(amountInput().element);
    expect((amountInput().element as HTMLInputElement).value).toBe('10');
    w.unmount();
  });

  it('says at the date that Spends go by it', async () => {
    toast.mockClear();
    const w = mountSheet(api(() => errorJson('balance_has_spends', 'Spends changed', 409)));
    await flushPromises();
    await dateInput().setValue('2026-09-12T10:00');
    await confirm().trigger('click');
    await flushPromises();
    expect(
      body().get('[data-testid="balance-recorded-at"] [data-slot="field-row-error"]').text(),
    ).toBe('После этого остатка меняли траты, поэтому его дату не изменить.');
    expect(toast).not.toHaveBeenCalled();
    w.unmount();
  });

  it('puts recorded_before_previous at the date field, not in a toast', async () => {
    toast.mockClear();
    const w = mountSheet(api(() => errorJson('recorded_before_previous', 'Too early', 400)));
    await flushPromises();
    await amountInput().setValue('12');
    await confirm().trigger('click');
    await flushPromises();

    const field = body().get('[data-testid="balance-recorded-at"]');
    expect(field.get('[data-slot="field-row-error"]').text()).toBe(
      ru.errors.recordedBeforePrevious,
    );
    expect(toast).not.toHaveBeenCalled();
    expect(w.emitted('update:open')).toBeFalsy();

    // Picking another date is the fix, so the words go with it.
    await dateInput().setValue('2026-09-12T10:00');
    expect(field.find('[data-slot="field-row-error"]').exists()).toBe(false);
    w.unmount();
  });

  it('points at the transfer when the entry is not a manual one', async () => {
    toast.mockClear();
    const w = mountSheet(
      api(() => errorJson('entry_not_manual', 'Change the transfer instead', 409)),
    );
    await flushPromises();
    await deleteConfirmed();

    expect(said(toast)).toContain(ru.errors.entryNotManual);
    expect(said(toast)).not.toContain(ru.errors.entryNotLatest);
    w.unmount();
  });

  it('closes and says the write is parked when there is no network', async () => {
    toast.mockClear();
    // What `fetch` rejects with when the device is offline.
    const fetch = api(() => {
      throw new TypeError('Failed to fetch');
    });
    const queryClient = new QueryClient({ defaultOptions: defaultQueryOptions });
    const w = mount(RecordBalanceSheet, {
      props: { accountId: acc.id, open: true },
      global: {
        plugins: [
          [VueQueryPlugin, { queryClient }],
          createI18n({ legacy: false, locale: 'ru', messages: { ru } }),
        ],
        provide: { [API_KEY as unknown as string]: { fetch } },
      },
      attachTo: document.body,
    });
    await flushPromises();
    // Now, and not before: a read that is answered shows that there is a network.
    onlineManager.setOnline(false);
    await amountInput().setValue('12');
    await confirm().trigger('click');
    // The mutation pauses only after the retryer's back-off.
    for (let i = 0; i < 400 && !w.emitted('update:open'); i++) {
      await new Promise((r) => setTimeout(r, 10));
      await flushPromises();
    }

    expect(w.emitted('update:open')?.at(-1)).toEqual([false]);
    expect(said(toast)).toEqual([ru.offline.saved]);
    /* Opened for the next one, the sheet does not wait for the parked one. */
    await w.setProps({ open: false });
    await w.setProps({ open: true });
    await flushPromises();
    await amountInput().setValue('13');
    expect(confirm().attributes('disabled')).toBeUndefined();
    onlineManager.setOnline(true);
    w.unmount();
  }, 15000);

  it('opens with what a write the server refused held, and sends it as a new one', async () => {
    // "Put it right" from the list of unsaved writes: the person sees what they
    // typed on the metro, changes what was wrong and saves.
    const fetch = api(() => created('120'));
    // Seconds the date field cannot show: the instant goes back as it was made,
    // or a write that landed later in the same minute would count as the newer one.
    const recordedAt = '2026-09-11T05:00:30.250Z';
    const w = mountSheet(fetch, { draft: { amount: '120', recordedAt, note: 'В метро' } });
    await flushPromises();

    expect((amountInput().element as HTMLInputElement).value).toBe('120');
    expect((dateInput().element as HTMLInputElement).value).toBe(toLocalInput(recordedAt));
    expect(
      (body().get('[data-testid="balance-note"] input').element as HTMLInputElement).value,
    ).toBe('В метро');
    expect(body().get('[data-slot="quick-action-sheet"]').text()).toContain(
      ru.accounts.balance.title,
    );

    await confirm().trigger('click');
    await flushPromises();
    const post = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'POST');
    expect(typedBody(post?.[1]?.body)).toEqual({
      amount: '120',
      recordedAt,
      note: 'В метро',
    });
    expect(w.emitted('saved')).toHaveLength(1);
    w.unmount();
  });

  it('does not say it saved when the write is refused', async () => {
    toast.mockClear();
    const fetch = api(() => errorJson('NOT_FOUND', 'Account not found', 404));
    const w = mountSheet(fetch, { draft: { amount: '120' } });
    await flushPromises();
    await confirm().trigger('click');
    await flushPromises();

    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true);
    expect(w.emitted('saved')).toBeUndefined();
    w.unmount();
  });
});

/** The example of a form while amounts are hidden, for the screens of TASK-117 to TASK-119. */
describe('RecordBalanceSheet while amounts are hidden', () => {
  const ask = vi.fn();
  beforeEach(() => {
    ask.mockReset();
    bindAmountPrivacy({
      hidden: () => true,
      label: () => 'Сумма скрыта',
      reveal: () => 'Показать суммы',
      ask,
    });
  });

  /** The whole page as it is with amounts hidden, short of what differs between any two mounts. */
  async function page(props: Parameters<typeof mountSheet>[1]) {
    const w = mountSheet(api(), props);
    await flushPromises();
    expect(leaks(document, ['1234567', '7654321'])).toEqual([]);
    // Generated ids count up from one mount to the next, and the sheet's
    // arrival is caught at whichever frame it has reached. Every other style
    // stays in the comparison: a width can say an amount too.
    const html = document.body.innerHTML
      .replace(/(reka-|v-)[\w-]*\d+/g, 'id')
      .replace(/opacity: [\d.]+;|translateY\([\d.]+px\)/g, 'arriving');
    w.unmount();
    document.body.innerHTML = '';
    return html;
  }

  it('is the same page whatever the amounts and the note are', async () => {
    const pages = new Set<string>();
    for (const amount of ['1234567', '-7654321.5', '10'])
      pages.add(await page({ entry: { ...entry, amount, note: `минус ${amount}` } }));
    expect(pages.size).toBe(1);
  });

  // The account holds 10. The sign and the colour of the change would tell one from the other.
  it('does not say whether the new amount is more or less than the old one', async () => {
    const pages = new Set<string>();
    for (const amount of ['1234567', '0.5', '10']) pages.add(await page({ draft: { amount } }));
    expect(pages.size).toBe(1);
  });

  it('asks to show amounts before it offers to delete one', async () => {
    const fetch = api();
    const w = mountSheet(fetch);
    await flushPromises();
    await body().get('[data-testid="balance-delete"]').trigger('click');
    await vi.dynamicImportSettled();
    await flushPromises();
    expect(ask).toHaveBeenCalledOnce();
    expect(dialog().exists()).toBe(false);
    expect(deletes(fetch)).toHaveLength(0);
    w.unmount();
  });
});

describe('asking what a balance paid for', () => {
  const b = {
    id: '33333333-3333-4333-8333-333333333333',
    name: 'Продукты',
    currency: 'RUB',
    monthlyLimit: '500',
    icon: null,
    activeFrom: '2025-01-01',
    activeTo: null,
  };
  function replies(budgets: object[] = [b], fell: string | null = '120', replay = false): Fetch {
    return vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/me/currencies') return currencies();
      if (path === '/budgets') return json(budgets);
      if (path === '/accounts') return json([{ ...acc, balance: '1412.90', hasSpends: false }]);
      if (init?.method === 'POST') {
        const res = json({ ...entry, amount: '1292.90', version: '8', fell }, 201);
        if (replay) res.headers.set('Idempotent-Replayed', 'true');
        return res;
      }
      return json([]);
    });
  }
  async function write(fetch: Fetch, closing = false) {
    const w = mountSheet(fetch, { closing });
    onTestFinished(() => w.unmount());
    await flushPromises();
    await amountInput().setValue('1292,90');
    await confirm().trigger('click');
    await vi.waitFor(() => expect(w.emitted('saved')).toBeTruthy(), { timeout: 5000 });
    await flushPromises();
    return w;
  }
  it('offers active budgets even if nobody marked a spending account', async () => {
    const w = await write(replies());
    await vi.waitFor(() => expect(body().find('[data-testid="distribution"]').exists()).toBe(true));
    expect(w.emitted('update:open')).toBeUndefined();
    expect(body().text()).toContain('Продукты');
    expect(body().get('[data-testid="recorded-line"]').text()).toMatch(/1\s292,90/);
  });
  it('removes the difference, excess, field and announcement when amounts are hidden', async () => {
    await write(replies([b], '1234567'));
    const field = () => body().get('[data-testid="distribution-rows"] input');
    const toggle = body().get('[data-testid="allocate-' + b.id + '"]');
    await toggle.trigger('click');
    await flushPromises();
    expect(body().get('[data-testid="distribution-said"]').text()).toMatch(/Продукты.*1.234.567/);
    await field().setValue('7654321');
    expect(body().text()).toContain('больше, чем ушло');
    const unbind = bindAmountPrivacy({
      hidden: () => true,
      label: () => 'Сумма скрыта',
      reveal: () => 'Показать суммы',
      ask: vi.fn(),
    });
    onTestFinished(unbind);
    await flushPromises();
    expect(leaks(document, ['1234567', '7654321', '6419754'])).toEqual([]);
    expect(body().text()).not.toMatch(/больше, чем ушло|Не из бюджетов|Осталось|Сверх бюджета/);
    expect(body().find('[data-slot="quick-action-confirm"]').exists()).toBe(false);
    expect(toggle.attributes('aria-pressed')).toBe('false');
  });
  it.each([
    ['no budget', [], '120', false, false],
    ['ended', [{ ...b, activeTo: '2025-12-01' }], '120', false, false],
    ['closing', [b], '120', true, false],
    ['replayed', [b], '120', false, true],
    ['old or higher', [b], null, false, false],
  ] as const)('closes as before for %s', async (_, budgets, fall, closing, replay) => {
    const w = await write(replies([...budgets], fall, replay), closing);
    expect(w.emitted('update:open')).toEqual([[false]]);
    expect(body().find('[data-testid="distribution"]').exists()).toBe(false);
  });
});
