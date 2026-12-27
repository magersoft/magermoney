import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import type { Component, Ref } from 'vue';
import { QueryClient } from '@tanstack/vue-query';
import { UpdateAccountInputSchema } from '@magermoney/contracts';
import { leaks } from '@magermoney/ui/test/leaks';
import { UNSAVED_KEY, unsavedWrites } from '../src/shared/api/unsaved-writes.js';
import { OWNER_KEY } from '../src/shared/api/use-api.js';
import AccountFormPage from '../src/modules/accounts/ui/AccountFormPage.vue';
import AccountsPage from '../src/modules/accounts/ui/AccountsPage.vue';
import InflowSheet from '../src/modules/income/ui/InflowSheet.vue';
import ManualRateSheet from '../src/modules/rates/ui/ManualRateSheet.vue';
import RatesPage from '../src/modules/rates/ui/RatesPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import TransferSheet from '../src/modules/transfers/ui/TransferSheet.vue';
import TransfersPage from '../src/modules/transfers/ui/TransfersPage.vue';
import { inflowDto, sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, mountAt, type Fetch } from './fixtures/income-mount.js';
import { amountsSwitch, settled, stillClock, wholePage } from './fixtures/hidden-amounts.js';
import { said } from './fixtures/toasts.js';

/**
 * Accounts, transfers, inflows and rates while amounts are hidden: the page is
 * one and the same whatever the amounts are, nothing that writes money goes out
 * before they are shown, and what was typed is there again afterwards.
 */
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const USD = '11111111-1111-4111-8111-111111111112';
const EUR = '22222222-2222-4222-8222-222222222223';
const OLD = '33333333-3333-4333-8333-333333333334';
const TRANSFER = '44444444-4444-4444-8444-444444444445';

/** Every amount a screen is given; the note is free text and holds one too. */
interface Amounts {
  one: string;
  other: string;
  rate: string;
  note: string | null;
}
const FIRST: Amounts = {
  one: '1234567.89',
  other: '7654321.5',
  rate: '1.234567',
  note: 'за 7654321',
};
/** Above and below the first in each place, on both sides of zero, and with nothing written down. */
const SETS: Amounts[] = [
  FIRST,
  { one: '98765432.1', other: '10.5', rate: '1234567.8', note: 'минус 1234567' },
  { one: '-7654321.5', other: '0', rate: '0.00001234567', note: null },
];
const KNOWN = ['1234567', '7654321', '98765432'];

const transferOf = (a: Amounts) => ({
  id: TRANSFER,
  fromAccountId: USD,
  toAccountId: EUR,
  amountSent: a.one,
  amountReceived: a.other,
  fee: null,
  occurredAt: '2026-09-11T00:00:00.000Z',
  realisedRate: a.rate,
  note: a.note,
});
const inflowOf = (a: Amounts) => ({
  ...inflowDto,
  amount: a.one,
  accountId: EUR,
  creditedAmount: a.other,
  realisedRateToUsd: a.note === null ? null : a.rate,
  note: a.note,
});

const reads = (init?: RequestInit) => (init?.method ?? 'GET') === 'GET';
function server(a: Amounts, over: Parameters<typeof apiOf>[0] = () => undefined) {
  return vi.fn(
    apiOf((path, init) => {
      const own = over(path, init);
      if (own) return own;
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      if (path === '/accounts' && reads(init))
        return json([
          acc(USD, 'USD', { balance: a.one, note: a.note }),
          acc(EUR, 'EUR', { balance: a.other, sortOrder: 1 }),
          acc(OLD, 'RUB', { balance: a.one, archivedAt: '2026-01-01T00:00:00.000Z' }),
        ]);
      if (path === '/accounts') return json(acc(USD, 'USD'), 201);
      if (path.startsWith('/transfers') && reads(init)) return json([transferOf(a)]);
      if (path.startsWith('/transfers')) return json(transferOf(a));
      if (path === '/income-sources') return json([sourceDto]);
      if (path.startsWith('/inflows')) return json(inflowOf(a));
      if (path.startsWith('/rates') && reads(init))
        return json([
          { base: 'EUR', quote: 'USD', value: a.rate, date: '2026-09-17', source: 'api' },
          { base: 'RUB', quote: 'USD', value: a.rate, date: '2026-09-17', source: 'manual' },
        ]);
      return undefined;
    }),
  );
}
const sentTo = (fetch: Fetch, method: string) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === method)
    .map(([path, init]) => ({
      path,
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    }));

const ask = vi.fn();
let hidden: Ref<boolean>;
const mounted: VueWrapper[] = [];
beforeEach(() => {
  stillClock();
  resetDisplayCurrency();
  hidden = amountsSwitch(false, ask);
});
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount();
  document.body.innerHTML = '';
  ask.mockReset();
  toast.mockReset();
});

const body = () => new DOMWrapper(document.body);
const find = (id: string) => body().find(`[data-testid="${id}"]`);
const get = (id: string) => body().get(`[data-testid="${id}"]`);
const confirm = () => body().get('[data-slot="quick-action-confirm"]');
const amount = () => body().get('[data-slot="quick-action-amount"] input');
const disabled = (w: Pick<DOMWrapper<Element>, 'attributes'>) =>
  w.attributes('disabled') !== undefined;
const heldByNote = () => body().get('[data-slot="note-row"] input');

async function open(
  screen: Component,
  fetch: Fetch,
  {
    at = '/',
    locale = 'ru' as 'ru' | 'en',
    ...props
  }: Record<string, unknown> & {
    at?: string;
    locale?: 'ru' | 'en';
  } = {},
) {
  const { wrapper } = await mountAt(
    screen,
    at,
    fetch,
    { props, global: { stubs: { Motion: { template: '<div><slot /></div>' } } } },
    false,
    undefined,
    locale,
  );
  mounted.push(wrapper as VueWrapper);
  await settled();
  return wrapper as VueWrapper;
}
async function show(yes: boolean) {
  hidden.value = !yes;
  await flushPromises();
}

const SCREENS: [string, Component, (a: Amounts) => Record<string, unknown>, (() => unknown)?][] = [
  ['the accounts', AccountsPage, () => ({ at: '/accounts' }), () => archived()],
  ['an account being edited', AccountFormPage, () => ({ at: `/accounts/${USD}/edit` })],
  ['the transfers', TransfersPage, () => ({ at: '/transfers' })],
  ['a transfer', TransferSheet, (a) => ({ open: true, transfer: transferOf(a) })],
  [
    'a refused transfer put right',
    TransferSheet,
    (a) => ({
      open: true,
      draft: {
        fromAccountId: USD,
        toAccountId: EUR,
        amountSent: a.one,
        amountReceived: a.other,
        note: a.note,
      },
    }),
  ],
  ['an inflow', InflowSheet, (a) => ({ open: true, inflow: inflowOf(a) })],
  ['the rates', RatesPage, () => ({ at: '/settings/rates' })],
  ['a manual rate', ManualRateSheet, () => ({ open: true, base: 'EUR' })],
];
const archived = () => body().get('[aria-controls="archived-accounts"]').trigger('click');

describe('while amounts are hidden', () => {
  describe.each(['ru', 'en'] as const)('in %s', (locale) => {
    it.each(SCREENS)('%s: the page is the same for any amounts', async (_, screen, props, then) => {
      const pages = new Set<string>();
      hidden.value = true;
      for (const a of SETS) {
        const w = await open(screen, server(a), { ...props(a), locale });
        await then?.();
        await flushPromises();
        expect(leaks(document, KNOWN)).toEqual([]);
        pages.add(wholePage());
        w.unmount();
        mounted.length = 0;
        document.body.innerHTML = '';
        resetDisplayCurrency();
      }
      expect(pages.size).toBe(1);
    });
  });

  // The answers come one by one and in any order, and the page is on the screen all the while.
  it.each(SCREENS)('%s: the same at every step of its loading', async (_, screen, props) => {
    hidden.value = true;
    for (const next of ['shift', 'pop'] as const) {
      const seen = new Set<string>();
      for (const a of SETS) {
        const answer = server(a);
        const held: (() => void)[] = [];
        const w = await open(
          screen,
          (path, init) => new Promise((come) => held.push(() => come(answer(path, init)))),
          props(a),
        );
        const steps = [wholePage()];
        while (held.length > 0) {
          held[next]()!();
          await settled();
          expect(leaks(document, KNOWN)).toEqual([]);
          steps.push(wholePage());
        }
        expect(new Set(steps).size).toBeGreaterThan(1);
        seen.add(steps.join('\n'));
        w.unmount();
        mounted.length = 0;
        document.body.innerHTML = '';
        resetDisplayCurrency();
      }
      expect(seen.size).toBe(1);
    }
  });

  // The control: with nothing hidden the same check finds the amounts.
  it.each(SCREENS)('%s: shown, the amounts are there to be found', async (name, screen, props) => {
    await open(screen, server(FIRST), props(FIRST));
    if (name === 'a manual rate') expect(document.body.textContent).toContain('1,23457');
    else if (name === 'the rates') expect(document.body.textContent).toContain('0,810001');
    else expect(leaks(document, KNOWN)).not.toEqual([]);
  });

  it('keeps the currency codes and the names in the lists of accounts', async () => {
    hidden.value = true;
    await open(TransferSheet, server(FIRST), { open: true });
    const options = get('transfer-from')
      .findAll('option')
      .map((o) => o.text());
    expect(options).toContain('Acc USD · USD');
    expect(options).toContain('Acc EUR · EUR');
  });

  // Bullets are for the eye: read aloud they are noise, or nothing.
  it.each(SCREENS)('%s: is heard in words', async (_, screen, props) => {
    hidden.value = true;
    await open(screen, server(FIRST), props(FIRST));
    const heard = document.body.cloneNode(true) as HTMLElement;
    for (const silent of heard.querySelectorAll('[aria-hidden="true"]')) silent.remove();
    // A button's own name is heard in place of what is inside it.
    for (const named of heard.querySelectorAll('button[aria-label]'))
      named.textContent = named.getAttribute('aria-label');
    expect(heard.textContent).not.toContain('•');
  });

  it('names the currency of a hidden amount', async () => {
    hidden.value = true;
    await open(TransfersPage, server(FIRST), { at: '/transfers' });
    const row = get(`transfer-${TRANSFER}`).text();
    expect(row).toContain('Сумма скрыта, USD');
    expect(row).toContain('Сумма скрыта, EUR');
  });
});

describe('the list of accounts', () => {
  const lists = async (balances: (string | null)[]) => {
    await open(
      AccountsPage,
      server(FIRST, (path, init) =>
        path === '/accounts' && reads(init)
          ? json([
              acc(USD, 'USD', { bank: 'Alpha', balance: balances[0] }),
              acc(EUR, 'EUR', { bank: 'Beta', balance: balances[1], sortOrder: 1 }),
              acc(OLD, 'RUB', { bank: 'Alpha', balance: balances[2], sortOrder: 2 }),
            ])
          : undefined,
      ),
      { at: '/accounts' },
    );
    const page = wholePage();
    for (const w of mounted.splice(0)) w.unmount();
    document.body.innerHTML = '';
    return page;
  };

  it.each([
    ['larger', ['200', '50', '90']],
    ['smaller', ['100', '50', '9000']],
    ['a debt', ['-150', '50', '90']],
    ['nothing', ['0', '0', '0']],
    ['never written down', [null, null, null]],
  ])(
    'the order, the groups and the second line are the same when an amount is %s',
    async (_, other) => {
      hidden.value = true;
      expect(await lists(other)).toBe(await lists(['150', '50', '90']));
      // And the observer sees the difference where there is one.
      hidden.value = false;
      expect(await lists(other)).not.toBe(await lists(['150', '50', '90']));
    },
  );
});

describe('the filter by amount', () => {
  const two = (usd: string, eur: string) =>
    server(FIRST, (path, init) =>
      path === '/accounts' && reads(init)
        ? json([acc(USD, 'USD', { balance: usd }), acc(EUR, 'EUR', { balance: eur })])
        : undefined,
    );
  const cards = () => body().findAll('a[data-testid^="account-row-"]').length;
  const chips = () => body().findAll('[data-slot="filter-chip"]').length;
  async function between(min: string) {
    await get('accounts-filter-open').trigger('click');
    await flushPromises();
    await get('filter-min').setValue(min);
    await get('filter-apply').trigger('click');
    await flushPromises();
  }

  it('is not in force while amounts are hidden, so what it leaves tells nothing', async () => {
    const pages = new Set<string>();
    // The first account is above the bound, then the second, then neither.
    for (const [usd, eur] of [
      ['9000000', '1'],
      ['1', '9000000'],
      ['1', '1'],
    ] as const) {
      await open(AccountsPage, two(usd, eur), { at: '/accounts' });
      await between('500000');
      expect(cards()).toBe(usd === eur ? 0 : 1);
      await show(false);
      expect(cards()).toBe(2);
      expect(chips()).toBe(0);
      expect(leaks(document, ['9000000', '500000'])).toEqual([]);
      pages.add(wholePage());
      await show(true);
      expect(cards()).toBe(usd === eur ? 0 : 1);
      for (const w of mounted.splice(0)) w.unmount();
      document.body.innerHTML = '';
      resetDisplayCurrency();
    }
    expect(pages.size).toBe(1);
  });

  it('keeps its bound when another filter is applied meanwhile', async () => {
    await open(AccountsPage, two('9000000', '1'), { at: '/accounts' });
    await between('500000');
    await show(false);
    await get('accounts-filter-open').trigger('click');
    await flushPromises();
    await get('filter-apply').trigger('click');
    await flushPromises();
    expect(cards()).toBe(2);
    await show(true);
    expect(cards()).toBe(1);
  });
});

describe('a bound left half-typed in the filter', () => {
  it('is applied as it was, and the button says nothing about it', async () => {
    const fetch = server(FIRST, (path, init) =>
      path === '/accounts' && reads(init)
        ? json([acc(USD, 'USD', { balance: '9000000' }), acc(EUR, 'EUR', { balance: '1' })])
        : undefined,
    );
    const cards = () => body().findAll('a[data-testid^="account-row-"]').length;
    await open(AccountsPage, fetch, { at: '/accounts' });
    await get('accounts-filter-open').trigger('click');
    await flushPromises();
    await get('filter-min').setValue('500000');
    await get('filter-apply').trigger('click');
    await flushPromises();
    expect(cards()).toBe(1);

    await get('accounts-filter-open').trigger('click');
    await flushPromises();
    // Passes through a number that would leave nothing on the page.
    await get('filter-min').setValue('99999999');
    await get('filter-min').setValue('1,000');
    expect(disabled(get('filter-apply'))).toBe(true);
    await show(false);
    expect(disabled(get('filter-apply'))).toBe(false);
    await get('filter-apply').trigger('click');
    await flushPromises();
    await show(true);
    expect(cards()).toBe(1);
  });
});

describe('the account form', () => {
  const edit = { at: `/accounts/${USD}/edit` };
  const note = () => body().find('textarea');

  it('hides the note and the opening balance half-typed, and gives both back with the focus', async () => {
    const fetch = server(FIRST);
    await open(AccountFormPage, fetch, { at: '/accounts/new' });
    await get('form-name').setValue('Карман');
    await get('form-bank').setValue('Банк');
    await get('form-opening').setValue('7654321');
    await note().setValue('всего 1234567');
    (note().element as HTMLElement).focus();

    await show(false);
    expect(leaks(document, KNOWN)).toEqual([]);
    expect(note().exists()).toBe(false);
    // What had the focus is gone; what stands in its place has it.
    expect((document.activeElement as HTMLElement).dataset.slot).toBe('hidden-field');
    expect((get('form-name').element as HTMLInputElement).value).toBe('Карман');

    await show(true);
    expect((note().element as HTMLTextAreaElement).value).toBe('всего 1234567');
    expect(document.activeElement).toBe(note().element);
    expect((get('form-opening').element as HTMLInputElement).value.replace(/\D/g, '')).toBe(
      '7654321',
    );
    expect(sentTo(fetch, 'POST')).toEqual([]);
  });

  it('saves a name with no question, and leaves the note it cannot show alone', async () => {
    const fetch = server(FIRST);
    hidden.value = true;
    await open(AccountFormPage, fetch, edit);
    await get('form-name').setValue('Кошелёк');
    await get('account-form').trigger('submit');
    await flushPromises();
    expect(ask).not.toHaveBeenCalled();
    const [patch] = sentTo(fetch, 'PATCH');
    expect(patch?.body).toMatchObject({ name: 'Кошелёк' });
    expect(patch?.body).not.toHaveProperty('note');
  });

  it('asks to show amounts first when the note was changed, by the button and from the keyboard', async () => {
    const fetch = server(FIRST);
    await open(AccountFormPage, fetch, edit);
    await note().setValue('теперь 7654321');
    await show(false);
    expect(disabled(get('form-submit'))).toBe(false);
    await get('form-submit').trigger('submit');
    await flushPromises();
    expect(ask).toHaveBeenCalledOnce();
    expect(sentTo(fetch, 'PATCH')).toEqual([]);

    await show(true);
    await get('account-form').trigger('submit');
    await flushPromises();
    expect(sentTo(fetch, 'PATCH').map((c) => c.body.note)).toEqual(['теперь 7654321']);
  });

  it.each(['500', '1,000'])('asks before it opens an account with %s typed', async (opening) => {
    const fetch = server(FIRST);
    await open(AccountFormPage, fetch, { at: '/accounts/new' });
    await get('form-opening').setValue(opening);
    await show(false);
    await get('account-form').trigger('submit');
    await flushPromises();
    expect(ask).toHaveBeenCalledOnce();
    expect(sentTo(fetch, 'POST')).toEqual([]);
  });

  it('does not say that a hidden opening balance is badly written', async () => {
    await open(AccountFormPage, server(FIRST), { at: '/accounts/new' });
    await get('form-opening').setValue('1,000');
    expect(disabled(get('form-submit'))).toBe(true);
    await show(false);
    expect(disabled(get('form-submit'))).toBe(false);
  });

  it('does not say it in the top bar either', async () => {
    const { wrapper } = await mountAt(
      AccountFormPage,
      '/accounts/new',
      server(FIRST),
      { global: { stubs: { Motion: { template: '<div><slot /></div>' } } } },
      true,
    );
    mounted.push(wrapper as VueWrapper);
    await flushPromises();
    const create = () => get('account-form-action');
    await get('form-name').setValue('Карман');
    await get('form-bank').setValue('Банк');
    wrapper.findComponent({ name: 'CountrySelect' }).vm.$emit('update:modelValue', 'RU');
    await flushPromises();
    expect(disabled(create())).toBe(false);
    await get('form-opening').setValue('1,000');
    expect(disabled(create())).toBe(true);
    await show(false);
    expect(disabled(create())).toBe(false);
  });
});

describe('a card in the account form', () => {
  const WHOLE = '4111 1111 1111 1234';
  const LEGACY = 'Visa 4111 1111 1111 1111';
  async function onCard(
    card: object = {},
    patched: () => Response = () => json(acc(USD, 'USD', { kind: 'card' })),
  ) {
    const fetch = server(FIRST, (path, init) => {
      if (init?.method === 'PATCH') return patched();
      return path === '/accounts' && reads(init)
        ? json([acc(USD, 'USD', { kind: 'card', cardType: 'debit', cardLast4: '4242', ...card })])
        : undefined;
    });
    await open(AccountFormPage, fetch, { at: `/accounts/${USD}/edit` });
    return fetch;
  }

  // A paste, a drop and autofill bring the whole text at once; a keyboard brings it digit by digit.
  const WAYS = [
    ['pasted', (text: string) => [text]],
    ['typed', (text: string) => [...text].map((_, i) => text.slice(0, i + 1))],
  ] as const;
  describe.each(['form-card-last4', 'form-card-network', 'form-card-tier'])('%s', (field) => {
    it.each(WAYS)(
      'keeps a whole number %s in sight, says why, and does not save it',
      async (_, by) => {
        const fetch = await onCard();
        const input = get(field);
        for (const text of by(WHOLE)) await input.setValue(text);
        expect((input.element as HTMLInputElement).value.replace(/\D/g, '')).toBe(
          '4111111111111234',
        );
        const said = body().get('[role="alert"]');
        expect(said.text()).toContain('достаточно последних четырёх цифр');
        expect(input.attributes('aria-invalid')).toBe('true');
        expect(input.attributes('aria-describedby')).toBe(said.attributes('id'));
        // Only the field itself holds it: not the card painted above, and not the request.
        expect(document.body.textContent!.replace(/\s/g, '')).not.toContain('41111111');

        (get('form-name').element as HTMLElement).focus();
        await get('account-form').trigger('submit');
        await flushPromises();
        expect(sentTo(fetch, 'PATCH')).toEqual([]);
        expect(document.activeElement).toBe(input.element);

        await input.setValue('1234');
        expect(body().find('[role="alert"]').exists()).toBe(false);
        await get('account-form').trigger('submit');
        await flushPromises();
        expect(sentTo(fetch, 'PATCH')).toHaveLength(1);
        expect(JSON.stringify(sentTo(fetch, 'PATCH')[0]?.body)).not.toContain('4111');
      },
    );
  });

  it('takes the last four, with whatever stands around them', async () => {
    await onCard();
    await get('form-card-last4').setValue('•• 1234');
    expect((get('form-card-last4').element as HTMLInputElement).value).toBe('1234');
    expect(body().find('[role="alert"]').exists()).toBe(false);
  });

  const typed = (field: string) => (get(field).element as HTMLInputElement).value;

  it('takes a name with digits in it, as the contract does', async () => {
    const fetch = await onCard();
    await get('form-card-tier').setValue('Visa Gold 2024 v12');
    expect(typed('form-card-tier')).toBe('Visa Gold 2024 v12');
    await get('account-form').trigger('submit');
    await flushPromises();
    expect(sentTo(fetch, 'PATCH')[0]?.body).toMatchObject({ cardTier: 'Visa Gold 2024 v12' });
  });

  it('shows an old whole number by its last four, and a new name goes without it', async () => {
    const fetch = await onCard({ cardNetwork: LEGACY });
    expect(typed('form-card-network')).toBe('Visa •• 1111');
    expect(leaks(document, ['411111111111'])).toEqual([]);
    await get('form-name').setValue('Кошелёк');
    await get('account-form').trigger('submit');
    await flushPromises();
    const [patch] = sentTo(fetch, 'PATCH');
    expect(patch?.body).toMatchObject({ name: 'Кошелёк' });
    expect(patch?.body).not.toHaveProperty('cardNetwork');
  });

  it('lets an old whole number be shortened and removed', async () => {
    const fetch = await onCard({ cardNetwork: LEGACY, cardTier: LEGACY });
    await get('form-card-network').setValue('Visa •• 111');
    expect(typed('form-card-network')).toBe('Visa •• 111');
    await get('form-card-network').setValue('Visa');
    await get('form-card-tier').setValue('');
    await get('account-form').trigger('submit');
    await flushPromises();
    expect(sentTo(fetch, 'PATCH')[0]?.body).toMatchObject({ cardNetwork: 'Visa', cardTier: null });
  });

  it.each([
    ['cardNetwork', 'form-card-network'],
    ['cardTier', 'form-card-tier'],
    ['cardLast4', 'form-card-last4'],
  ])('says the server’s refusal of %s at that field, and goes there', async (field, testid) => {
    await onCard({}, () => json({ code: 'full_card_number', message: 'no', field }, 400));
    await get('account-form').trigger('submit');
    await flushPromises();
    const said = body().get('[role="alert"]');
    expect(said.text()).toContain('достаточно последних четырёх цифр');
    expect(get(testid).attributes('aria-describedby')).toBe(said.attributes('id'));
    expect(document.activeElement).toBe(get(testid).element);
    expect(get(testid).element.closest('label, div')!.compareDocumentPosition(said.element)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(toast).not.toHaveBeenCalled();
  });

  it('opens on an edit the server refused, with its number cut, and lets it go once saved', async () => {
    const OWNER = '99999999-9999-4999-8999-999999999999';
    const refused = {
      id: 'w-edit',
      mutationKey: ['accounts', 'update'],
      variables: {
        ownerId: OWNER,
        id: USD,
        input: { name: 'Кошелёк', kind: 'card', cardNetwork: LEGACY, note: 'за 7654321' },
      },
      status: 400,
      code: 'full_card_number',
      madeAt: 1,
      refusedAt: 2,
    };
    const foreign = {
      ...refused,
      id: 'w-foreign',
      variables: { ...refused.variables, ownerId: 'x' },
    };
    const fetch = await onCard({ cardNetwork: 'Visa' });
    mounted.pop()!.unmount();
    const at = async (id: string) => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      qc.setQueryData(UNSAVED_KEY, [refused, foreign]);
      const { wrapper } = await mountAt(
        AccountFormPage,
        `/accounts/${USD}/edit?unsaved=${id}`,
        fetch,
        {
          global: {
            stubs: { Motion: { template: '<div><slot /></div>' } },
            provide: { [OWNER_KEY as symbol]: () => OWNER },
          },
        },
        false,
        qc,
      );
      mounted.push(wrapper as VueWrapper);
      await flushPromises();
      return qc;
    };
    await at('w-foreign');
    expect(typed('form-name')).not.toBe('Кошелёк');
    mounted.pop()!.unmount();

    const qc = await at('w-edit');
    expect(typed('form-name')).toBe('Кошелёк');
    expect(typed('form-card-network')).toBe('Visa •• 1111');
    await get('account-form').trigger('submit');
    await flushPromises();
    const [patch] = sentTo(fetch, 'PATCH');
    expect(patch?.body).toMatchObject({ name: 'Кошелёк', note: 'за 7654321' });
    expect(UpdateAccountInputSchema.safeParse(patch?.body).success).toBe(true);
    await vi.waitFor(() => expect(unsavedWrites(qc).map((w) => w.id)).toEqual(['w-foreign']));
  });

  it('keeps the last four on the card while amounts are hidden', async () => {
    hidden.value = true;
    await onCard();
    expect(document.body.textContent).toContain('•• 4242');
  });
});

describe('a transfer', () => {
  const editing = { open: true, transfer: transferOf(FIRST) };

  it('is neither corrected nor deleted before amounts are shown', async () => {
    const fetch = server(FIRST);
    hidden.value = true;
    const w = await open(TransferSheet, fetch, editing);
    await confirm().trigger('click');
    await get('transfer-delete').trigger('click');
    await flushPromises();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(sentTo(fetch, 'PATCH')).toEqual([]);
    expect(sentTo(fetch, 'DELETE')).toEqual([]);

    // Showing them does nothing by itself; the second press does.
    await show(true);
    expect(sentTo(fetch, 'DELETE')).toEqual([]);
    await get('transfer-delete').trigger('click');
    await flushPromises();
    expect(sentTo(fetch, 'DELETE')).toHaveLength(1);
    expect(w.emitted('update:open')?.at(-1)).toEqual([false]);
  });

  it('keeps what was typed and where, across hiding and showing', async () => {
    const fetch = server(FIRST);
    await open(TransferSheet, fetch, editing);
    await amount().setValue('98765432');
    await heldByNote().setValue('стало 98765432');
    (heldByNote().element as HTMLElement).focus();
    await show(false);
    expect(leaks(document, KNOWN)).toEqual([]);
    expect((document.activeElement as HTMLElement).dataset.slot).toBe('hidden-field');
    await show(true);
    expect(document.activeElement).toBe(heldByNote().element);
    await confirm().trigger('click');
    await flushPromises();
    expect(sentTo(fetch, 'PATCH')).toHaveLength(1);
    expect(sentTo(fetch, 'PATCH')[0]?.body).toMatchObject({
      amountSent: '98765432',
      note: 'стало 98765432',
    });
  });

  it('already on its way is neither stopped nor sent twice by hiding amounts', async () => {
    let answer!: (r: Response) => void;
    const base = server(FIRST);
    const fetch = vi.fn((path: string, init?: RequestInit) =>
      init?.method === 'PATCH'
        ? new Promise<Response>((resolve) => (answer = resolve))
        : base(path, init),
    );
    const w = await open(TransferSheet, fetch, editing);
    await amount().setValue('98765432');
    await confirm().trigger('click');
    await flushPromises();
    await show(false);
    await confirm().trigger('click');
    await show(true);
    await confirm().trigger('click');
    await show(false);
    answer(json(transferOf(FIRST)));
    await flushPromises();
    expect(sentTo(fetch, 'PATCH')).toHaveLength(1);
    expect(
      vi.mocked(fetch).mock.calls.find(([, i]) => i?.method === 'PATCH')?.[1]?.signal?.aborted,
    ).not.toBe(true);
    expect(w.emitted('saved')).toHaveLength(1);
    expect(w.emitted('update:open')?.at(-1)).toEqual([false]);
  });

  it('refused over the amounts says so only where they are shown', async () => {
    const refuse = () => json({ code: 'INSUFFICIENT_FUNDS', message: 'no' }, 422);
    const base = server(FIRST);
    const answers: ((r: Response) => void)[] = [];
    const fetch = vi.fn((path: string, init?: RequestInit) =>
      init?.method === 'PATCH'
        ? new Promise<Response>((resolve) => answers.push(resolve))
        : base(path, init),
    );
    await open(TransferSheet, fetch, editing);
    await confirm().trigger('click');
    await flushPromises();
    await show(false);
    answers[0]!(refuse());
    await flushPromises();
    expect(said(toast).join()).not.toContain('не хватает');
    await show(true);
    await confirm().trigger('click');
    await flushPromises();
    answers[1]!(refuse());
    await flushPromises();
    expect(said(toast).at(-1)).toContain('не хватает');
    await show(false);
    expect(said(toast).join()).not.toContain('не хватает');
  });
});

describe('an inflow', () => {
  it('is not deleted before amounts are shown', async () => {
    const fetch = server(FIRST);
    hidden.value = true;
    await open(InflowSheet, fetch, { open: true, inflow: inflowOf(FIRST) });
    await get('inflow-delete').trigger('click');
    await confirm().trigger('click');
    await flushPromises();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(sentTo(fetch, 'DELETE')).toEqual([]);
    expect(sentTo(fetch, 'PATCH')).toEqual([]);
  });

  it('does not say that a hidden amount is missing or zero', async () => {
    const states = new Set<boolean>();
    for (const typed of ['', '0', '7654321']) {
      await open(InflowSheet, server(FIRST), { open: true, sourceId: sourceDto.id });
      if (typed) await amount().setValue(typed);
      await show(false);
      states.add(disabled(confirm()));
      await show(true);
      for (const w of mounted.splice(0)) w.unmount();
    }
    expect([...states]).toEqual([false]);
  });

  it('opens on its note and its rate again once they are shown', async () => {
    hidden.value = true;
    await open(InflowSheet, server(FIRST), { open: true, inflow: inflowOf(FIRST) });
    expect(get('inflow-more').attributes('aria-expanded')).toBe('false');
    await show(true);
    expect(get('inflow-more').attributes('aria-expanded')).toBe('true');
    expect((heldByNote().element as HTMLInputElement).value).toBe(FIRST.note);
  });

  it('keeps the place in the note under «more» when amounts are hidden', async () => {
    await open(InflowSheet, server(FIRST), { open: true, inflow: inflowOf(FIRST) });
    (heldByNote().element as HTMLElement).focus();
    await show(false);
    expect(get('inflow-more').attributes('aria-expanded')).toBe('true');
    expect(leaks(document, KNOWN)).toEqual([]);
    const row = body().get('[data-slot="note-row"]').element;
    expect(row.contains(document.activeElement)).toBe(true);
  });

  it('keeps the credited amount and the rate typed before hiding', async () => {
    const fetch = server(FIRST);
    await open(InflowSheet, fetch, { open: true, inflow: inflowOf(FIRST) });
    await get('inflow-credited').setValue('98765432');
    (get('inflow-credited').element as HTMLElement).focus();
    await show(false);
    expect(leaks(document, KNOWN)).toEqual([]);
    await show(true);
    expect(document.activeElement).toBe(get('inflow-credited').element);
    await confirm().trigger('click');
    await flushPromises();
    expect(sentTo(fetch, 'PATCH').map((c) => c.body.creditedAmount)).toEqual(['98765432']);
  });
});

describe('the rates', () => {
  it('neither removes nor saves a manual rate before amounts are shown', async () => {
    const fetch = server(FIRST);
    hidden.value = true;
    await open(RatesPage, fetch, { at: '/settings/rates' });
    const remove = body().get('[aria-label="Убрать ручной курс"]');
    await remove.trigger('click');
    await flushPromises();
    expect(ask).toHaveBeenCalledOnce();
    expect(sentTo(fetch, 'DELETE')).toEqual([]);

    await get('rates-set-manual').trigger('click');
    await flushPromises();
    expect(disabled(get('manual-save'))).toBe(false);
    await get('manual-save').trigger('submit');
    await flushPromises();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(sentTo(fetch, 'PUT')).toEqual([]);
    expect(sentTo(fetch, 'POST')).toEqual([]);
  });

  it('names a hidden rate in words', async () => {
    hidden.value = true;
    await open(RatesPage, server(FIRST), { at: '/settings/rates' });
    const rate = get('rate-row-RUB').get('button');
    expect(rate.attributes('aria-label')).toBe('1 RUB = Сумма скрыта, EUR');
  });

  it('keeps the rate typed before hiding', async () => {
    await open(ManualRateSheet, server(FIRST), { open: true, base: 'EUR' });
    await get('manual-value').setValue('1,2345678');
    await show(false);
    expect(leaks(document, ['12345678'])).toEqual([]);
    expect(find('manual-save').exists()).toBe(true);
    await show(true);
    expect((get('manual-value').element as HTMLInputElement).value).toBe('1,2345678');
  });
});
