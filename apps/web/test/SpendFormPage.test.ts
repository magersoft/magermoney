import { leaks } from '@magermoney/ui/test/leaks';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { DOMWrapper, enableAutoUnmount } from '@vue/test-utils';
import type { AccountDto, SpendDto } from '@magermoney/contracts';
import SpendFormPage from '../src/modules/plan/ui/SpendFormPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { amountsSwitch, settled, stillClock, wholePage } from './fixtures/hidden-amounts.js';
import { json, mountAt } from './fixtures/income-mount.js';
import {
  CARD,
  CLOTHES,
  FOOD,
  OUT,
  BUDGETS,
  budgetDto,
  budgetWorld,
  cardDto,
  spendDto,
  spendId,
} from './fixtures/spends.js';

enableAutoUnmount(afterEach);
beforeEach(() => {
  resetDisplayCurrency();
  stillClock(new Date('2026-12-30T12:00:00.000Z'));
  amountsSwitch(false);
});
afterEach(() => {
  amountsSwitch(false);
  vi.restoreAllMocks();
});

const norm = (text: string) => text.replace(/\s/g, ' ').trim();
const page = () => new DOMWrapper(document.body);
const at = (id: string) => page().get(`[data-testid="${id}"]`);
const has = (id: string) => page().find(`[data-testid="${id}"]`).exists();
const said = (id: string) => norm(at(id).text());
const stated = (n: number, amount: string, time: string) => ({
  id: spendId(n),
  version: '1',
  amount,
  at: time,
});
/** Recorded today over the balance of the 26th, 18,00 for a restaurant: B1 of the examples. */
const LUNCH = spendDto(20, { budgetId: OUT, amount: '18', spentOn: '2026-12-30' });
const AFTER_LUNCH = cardDto({ balance: '1394.90', current: { id: spendId(902), version: '1' } });

type Write = { method: string; body: Record<string, unknown>; version: string | null };

/* What was written over a record is remembered by its id, past the end of a test. */
let serial = 100;
async function open(
  given: SpendDto,
  account: AccountDto,
  {
    answer,
    from,
    ...over
  }: Parameters<typeof budgetWorld>[0] & {
    answer?: (write: Write, now: ReturnType<typeof budgetWorld>['now']) => Response | undefined;
    from?: string;
  } = {},
) {
  const spend = { ...given, id: spendId(++serial) };
  const writes: Write[] = [];
  const { now, fetch } = budgetWorld({
    accounts: [account],
    spends: [spend],
    ...over,
    own: (path, init) => {
      if (path !== `/spends/${spend.id}`) return undefined;
      const method = init!.method!;
      const mine = now.spends.find((s) => s.id === spend.id)!;
      const write = {
        method,
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        version: new Headers(init?.headers).get('record-version'),
      };
      writes.push(write);
      const own = answer?.(write, now);
      if (own) return own;
      if (method === 'DELETE') {
        now.spends = [];
        return new Response(null, { status: 204 });
      }
      const fields = Object.fromEntries(Object.entries(write.body).filter(([f]) => f !== 'seen'));
      const next = { ...mine, ...fields, version: '2' };
      now.spends = [next];
      return json(next);
    },
  });
  const address = `/plan/spends/${spend.id}/edit`;
  const { wrapper, router } = await mountAt(SpendFormPage, address, fetch, {}, true);
  if (from) Object.defineProperty(router.options.history, 'state', { value: { back: from } });
  await settled();
  await settled();
  const save = async () => {
    await page().get('form').trigger('submit');
    await settled();
    await settled();
  };
  const type = async (id: string, value: string) => {
    await at(id).get('input').setValue(value);
    await settled();
  };
  return { now, writes, wrapper, router, save, type, address };
}

const refusal = (code: string, status = 409, current?: object) =>
  json({ code, message: 'x', ...(current && { current }) }, status);
/** The words of a save or a deletion stand under the form. */
const words = () => said('form-words');
const asked = async () => {
  await vi.waitFor(() => expect(has('spend-delete-question')).toBe(true));
  return said('spend-delete-question');
};

describe('SpendFormPage', () => {
  it('says what the account comes to before the press, and sends what was changed (C1)', async () => {
    const account = cardDto({ balance: '1364.90', current: { id: spendId(903), version: '1' } });
    const { writes, save, type, router } = await open(LUNCH, account);
    expect(said('spend-account')).toBe('СчётКарта');
    /* Nothing is changed yet, so there is nothing to say of it. */
    expect(said('spend-promise')).toBe('');
    await type('spend-amount', '25');
    expect(said('spend-promise')).toBe('На счёте станет € 1 357,90.');
    await save();
    expect(writes).toEqual([
      {
        method: 'PATCH',
        version: '1',
        body: {
          amount: '25',
          currency: 'EUR',
          seen: { current: account.current, stated: { id: spendId(901), version: '1' } },
        },
      },
    ]);
    expect(router.currentRoute.value.path).toBe(`/plan/budgets/${OUT}`);
  });

  it('leaves the account as it is for one taken from a balance (A3)', async () => {
    const spend = spendDto(21, {
      budgetId: FOOD,
      amount: '80',
      way: 'balance',
      spentOn: '2026-12-26',
    });
    const { writes, save, type } = await open(spend, cardDto({ balance: '1292.90' }));
    expect(has('spend-way')).toBe(false);
    await type('spend-amount', '150');
    expect(said('spend-promise')).toBe('Счёт не изменится.');
    await save();
    expect(writes.map((w) => w.body)).toEqual([{ amount: '150', currency: 'EUR' }]);
  });

  it('says of one a balance was written after that the account stays, and never sends its way (C3)', async () => {
    const account = cardDto({
      balance: '1300',
      current: { id: spendId(904), version: '1' },
      stated: stated(904, '1300', '2026-12-30T11:00:00.000Z'),
    });
    const { writes, save, type } = await open(LUNCH, account);
    expect(has('spend-way')).toBe(false);
    await type('spend-amount', '25');
    await type('spend-day', '2026-12-29');
    expect(said('spend-promise')).toBe('Счёт не изменится: после траты вы записали остаток.');
    await save();
    expect(writes[0]!.body).toMatchObject({ amount: '25', spentOn: '2026-12-29' });
    expect(writes[0]!.body).not.toHaveProperty('way');
  });

  describe('of the day the balance was written', () => {
    const account = cardDto({
      balance: '112',
      current: { id: spendId(906), version: '1' },
      stated: stated(905, '100', '2026-12-30T08:00:00.000Z'),
    });

    it('asks with the present answer in place, and each says what it leaves (B5)', async () => {
      const { writes, save } = await open(LUNCH, account);
      expect(at('spend-way').element.tagName).toBe('FIELDSET');
      expect(norm(at('spend-way').get('legend').text())).toBe(
        'Когда вы записали € 100,00 на «Карта», эти € 18,00 уже списали?',
      );
      expect(
        at('spend-way')
          .findAll('label')
          .map((l) => norm(l.text())),
      ).toEqual(['Уже списали, останется € 130,00', 'Ещё нет, станет € 112,00']);
      expect((at('spend-way-debit').element as HTMLInputElement).checked).toBe(true);
      await at('spend-way-counted').setValue(true);
      /* The answer has said it. */
      expect(said('spend-promise')).toBe('');
      await save();
      expect(writes[0]!.body).toMatchObject({ way: 'counted', spentOn: '2026-12-30' });
    });

    it('asks afresh when the day becomes that one, and saves nothing without an answer', async () => {
      const spend = spendDto(22, {
        budgetId: OUT,
        amount: '18',
        way: 'counted',
        spentOn: '2026-12-29',
        createdAt: '2026-12-30T09:00:00.000Z',
      });
      const { writes, save, type } = await open(spend, { ...account, balance: '130' });
      expect(has('spend-way')).toBe(false);
      await type('spend-day', '2026-12-30');
      const checked = () =>
        at('spend-way')
          .findAll('input')
          .map((i) => (i.element as HTMLInputElement).checked);
      expect(checked()).toEqual([false, false]);
      await save();
      expect(writes).toEqual([]);
      expect(said('spend-way')).toContain('Выберите, списали ли эти деньги');
      await at('spend-way-debit').setValue(true);
      await save();
      expect(writes[0]!.body).toMatchObject({ way: 'debit', spentOn: '2026-12-30' });
    });

    it('settles a day before it or after it by itself', async () => {
      const { writes, save, type } = await open(LUNCH, account);
      await type('spend-day', '2026-12-28');
      expect(has('spend-way')).toBe(false);
      expect(said('spend-promise')).toBe('На счёте станет € 130,00.');
      await save();
      expect(writes[0]!.body).toMatchObject({ way: 'counted', spentOn: '2026-12-28' });
    });
  });

  it('shows the new number and waits for another press when the balance has changed (B7)', async () => {
    const moved = cardDto({ balance: '1424.90', current: { id: spendId(907), version: '1' } });
    let first = true;
    const { writes, save, type, router, address } = await open(LUNCH, AFTER_LUNCH, {
      answer(_, now) {
        if (!first) return undefined;
        first = false;
        now.accounts = [moved];
        return refusal('spend_balance_changed', 409, moved);
      },
    });
    await type('spend-amount', '20');
    expect(said('spend-promise')).toBe('На счёте станет € 1 392,90.');
    await save();
    expect(router.currentRoute.value.path).toBe(address);
    expect(words()).toContain('Остаток на счёте изменился. Проверьте, сколько станет');
    expect(said('spend-promise')).toBe('На счёте станет € 1 422,90.');
    expect(writes).toHaveLength(1);
    await save();
    expect(writes[1]!.body.seen).toMatchObject({ current: moved.current });
    expect(router.currentRoute.value.path).toBe(`/plan/budgets/${OUT}`);
  });

  it('tells before a deletion what the account comes to, and deletes over that (C2)', async () => {
    const account = cardDto({ balance: '1357.90', current: { id: spendId(908), version: '1' } });
    const { writes, router } = await open({ ...LUNCH, amount: '25', accountAmount: '25' }, account);
    await at('spend-delete').trigger('click');
    await settled();
    expect(await asked()).toContain('На счёте станет € 1 382,90.');
    await at('spend-delete-confirm').trigger('click');
    await settled();
    await settled();
    expect(writes).toEqual([
      {
        method: 'DELETE',
        version: '1',
        body: {
          seen: { current: account.current, stated: { id: spendId(901), version: '1' } },
        },
      },
    ]);
    expect(router.currentRoute.value.path).toBe(`/plan/budgets/${OUT}`);
  });

  it('puts the question again over the new balance (B7, a deletion)', async () => {
    const moved = cardDto({ balance: '1424.90', current: { id: spendId(909), version: '1' } });
    let first = true;
    const { writes } = await open(LUNCH, AFTER_LUNCH, {
      answer(_, now) {
        if (!first) return undefined;
        first = false;
        now.accounts = [moved];
        return refusal('spend_balance_changed', 409, moved);
      },
    });
    await at('spend-delete').trigger('click');
    await settled();
    await at('spend-delete-confirm').trigger('click');
    await settled();
    await settled();
    expect(writes).toHaveLength(1);
    expect(await asked()).toContain('Остаток на счёте изменился. На счёте станет € 1 442,90.');
    await at('spend-delete-confirm').trigger('click');
    await settled();
    expect(writes[1]!.body).toMatchObject({ seen: { current: moved.current } });
  });

  it('works out the price of another currency only about', async () => {
    const { type } = await open(
      spendDto(23, {
        budgetId: OUT,
        amount: '20',
        currency: 'USD',
        accountAmount: '16',
        budgetAmount: '16',
        spentOn: '2026-12-30',
      }),
      AFTER_LUNCH,
    );
    await type('spend-amount', '25');
    expect(said('spend-promise')).toBe(
      'На счёте станет примерно € 1 390,90. Точную сумму даст следующий остаток.',
    );
  });

  it('moves it under another Budget or none, but not under one that is not there on that day', async () => {
    const { writes, save, type } = await open(LUNCH, AFTER_LUNCH, {
      budgets: [
        ...BUDGETS.filter((b) => b.id !== CLOTHES),
        budgetDto(CLOTHES, 'Одежда', '100', { activeFrom: '2026-12-20' }),
      ],
    });
    const select = at('spend-budget').get('select');
    expect(select.findAll('option').map((o) => o.text())).toEqual([
      'Такси',
      'Продукты',
      'Рестораны',
      'Одежда',
      'Без бюджета',
    ]);
    await select.setValue(CLOTHES);
    await type('spend-day', '2026-12-19');
    await save();
    expect(said('spend-budget')).toContain('«Одежда» начинается 20 декабря');
    expect(writes).toEqual([]);
    await type('spend-day', '2026-12-30');
    await select.setValue('');
    expect(said('spend-promise')).toBe('Счёт не изменится.');
    await save();
    expect(writes[0]!.body).toMatchObject({ budgetId: null });
  });

  it('names what is wrong at its field', async () => {
    const { writes, save, type } = await open(LUNCH, AFTER_LUNCH);
    await type('spend-amount', '0');
    await type('spend-day', '2026-12-31');
    await save();
    expect(said('spend-amount')).toContain('Впишите сумму больше нуля');
    expect(said('spend-day')).toContain('Этот день ещё не наступил');
    expect(writes).toEqual([]);
  });

  it.each([
    ['spends_read_only', 503, 'Сейчас траты можно только смотреть. Попробуйте позже.'],
    ['INSUFFICIENT_FUNDS', 422, 'на счёте не хватает денег'],
    ['amount_too_small', 400, 'Сумма слишком мала'],
  ])('tells in words why it was not saved: %s', async (code, status, text) => {
    const { save, type, router, address } = await open(LUNCH, AFTER_LUNCH, {
      answer: () => refusal(code, status),
    });
    await type('spend-amount', '19');
    await save();
    expect(words().toLowerCase()).toContain(text.toLowerCase());
    expect(router.currentRoute.value.path).toBe(address);
  });

  it('says of a deletion too that Spends are only to be read', async () => {
    await open(LUNCH, AFTER_LUNCH, { answer: () => refusal('spends_read_only', 503) });
    await at('spend-delete').trigger('click');
    await settled();
    await at('spend-delete-confirm').trigger('click');
    await settled();
    await settled();
    expect(words()).toContain('Сейчас траты можно только смотреть. Попробуйте позже.');
  });

  it('asks about a day and its answer together when somebody else has changed them', async () => {
    const account = cardDto({
      balance: '112',
      stated: stated(905, '100', '2026-12-30T08:00:00.000Z'),
    });
    const theirs = { ...LUNCH, version: '7', way: 'counted' as const };
    const { save, type } = await open(LUNCH, account, {
      answer: (write) =>
        write.version === '1'
          ? refusal('record_changed', 409, { ...theirs, id: spendId(serial) })
          : undefined,
    });
    await type('spend-day', '2026-12-29');
    await type('spend-day', '2026-12-30');
    await save();
    await vi.waitFor(() => expect(has('changed-elsewhere')).toBe(true));
    expect(said('changed-elsewhere')).toMatch(/Списание.*уже списали.*ещё не списали/);
  });

  it('is only to be read without a network', async () => {
    await open(LUNCH, AFTER_LUNCH);
    window.dispatchEvent(new Event('offline'));
    onTestFinished(() => void window.dispatchEvent(new Event('online')));
    await settled();
    expect(at('form-submit').attributes('disabled')).toBeDefined();
    expect(at('spend-delete').attributes('disabled')).toBeDefined();
    expect(words()).toContain('Нет связи');
  });

  it('says that there is no such Spend, and leads to the Budgets', async () => {
    await open(LUNCH, AFTER_LUNCH, { spends: [] });
    const main = page().get('main');
    expect(main.text()).toContain('Трата не найдена');
    expect(main.get('a').attributes('href')).toBe('/plan?tab=budgets');
  });

  it('goes back to the account it was opened from', async () => {
    const { router, save, type } = await open(LUNCH, AFTER_LUNCH, { from: `/accounts/${CARD}` });
    await type('spend-note', 'обед');
    await save();
    expect(router.currentRoute.value.path).toBe(`/accounts/${CARD}`);
  });

  it('looks the same with amounts hidden, whatever they are', async () => {
    amountsSwitch(true);
    const pages: string[] = [];
    for (const [amount, balance] of [
      ['181234.56', '1394876.90'],
      ['259876.54', '9357123.45'],
    ] as const) {
      const account = cardDto({
        balance,
        current: { id: spendId(906), version: '1' },
        stated: stated(905, balance, '2026-12-30T08:00:00.000Z'),
      });
      const spend = { ...LUNCH, amount, accountAmount: amount, budgetAmount: amount, note: amount };
      const { wrapper } = await open(spend, account);
      expect(leaks(document, [amount.replace('.', ''), balance.replace('.', '')])).toEqual([]);
      expect(said('spend-promise')).toBe('');
      pages.push(wholePage());
      wrapper.unmount();
    }
    expect(pages[0]).toBe(pages[1]);
  });
});
