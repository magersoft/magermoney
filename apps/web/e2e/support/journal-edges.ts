import type { Page } from '@playwright/test';
import type { AccountDto, CurrencyDto, InflowDto, TransferDto } from '@magermoney/contracts';
import { SystemClock } from '@magermoney/domain';

/** Drive the ordinary demo to the edges of the journal without changing its saved records. */
export async function journalEdges(page: Page, api: string, accounts: AccountDto[]) {
  const account = (currency: string) => accounts.find((a) => a.currency === currency)!;
  const btc = account('BTC');
  const yen = account('USD');
  const rub = account('RUB');
  const card = accounts.find((a) => a.currency === 'EUR')!;
  const long = 'Совместный накопительный счёт на путешествия, ремонт и непредвиденные траты семь';
  Object.assign(btc, { name: long, balance: '123456789.12345678' });
  Object.assign(account('USDT'), { currency: 'BTC', balance: '-123.12345678' });
  Object.assign(yen, { currency: 'JPY', name: 'Долгосрочный вклад', balance: '1234567890123' });
  Object.assign(rub, {
    balance: '1000000000000.12',
    name: 'Сбережения',
    bank: 'Гранит',
    cardLast4: '1234',
  });
  Object.assign(card, { name: 'Сбережения', bank: 'Гранит', cardLast4: '5678' });
  const other = accounts.find((a) => a.currency === 'KZT')!;
  Object.assign(other, { name: 'Сбережения', bank: 'Лазурь' });
  const past = '2019-12-01T10:00:00Z';
  const today = new SystemClock().today();
  const movements = [
    [btc, yen],
    [rub, card],
    [card, other],
  ] as const;
  const transfers: TransferDto[] = movements.map(([from, to], i) => ({
    id: crypto.randomUUID(),
    fromAccountId: from.id,
    toAccountId: to.id,
    amountSent: i === 0 ? '123456789.12345678' : '1000000000000.12',
    amountReceived: '1234567890123',
    occurredAt: past,
    fee: null,
    note: null,
    realisedRate: '1',
  }));
  const state = {
    accounts: 'ok' as 'ok' | 'failed' | 'missing',
    inflows: 'ok' as 'ok' | 'failed' | 'empty',
  };
  const failed = {
    status: 500,
    headers: { 'access-control-allow-origin': '*' },
    json: { code: 'test', message: '' },
  };
  await page.route(api + '/me/currencies', async (route) => {
    const response = await route.fetch();
    const json: CurrencyDto[] = await response.json();
    const usd = json.find((c) => c.code === 'USD')!;
    await route.fulfill({
      response,
      json: [...json, { ...usd, code: 'JPY', scale: 0, symbol: '¥' }],
    });
  });
  await page.route(api + '/accounts', (route) =>
    route.fulfill(
      state.accounts === 'failed' ? failed : { json: state.accounts === 'missing' ? [] : accounts },
    ),
  );
  await page.route(api + '/transfers?**', (route) => route.fulfill({ json: transfers }));
  await page.route(api + '/accounts/' + yen.id + '/balances?**', (route) =>
    route.fulfill({
      json: ['transfer', 'inflow'].map((origin, i) => ({
        id: crypto.randomUUID(),
        accountId: yen.id,
        amount: i ? '2345678901234' : yen.balance,
        recordedAt: today + 'T0' + (9 - i) + ':00:00Z',
        origin,
        transferId: i ? null : transfers[0]!.id,
        note: null,
      })),
    }),
  );
  await page.route(api + '/accounts/' + rub.id + '/balances?**', (route) =>
    route.fulfill({
      json: ['1000000000000.12', '125.33', '0'].map((amount, i) => ({
        id: crypto.randomUUID(),
        accountId: rub.id,
        amount,
        recordedAt: today + 'T0' + (9 - i) + ':00:00Z',
        origin: 'manual',
        transferId: null,
        note: null,
      })),
    }),
  );
  await page.route(api + '/inflows?**', async (route) => {
    if (state.inflows === 'failed') return route.fulfill(failed);
    const response = await route.fetch();
    const rows: InflowDto[] = await response.json();
    const json =
      state.inflows === 'empty'
        ? []
        : rows.slice(0, 1).map((row) => ({
            ...row,
            receivedOn: past.slice(0, 10),
            currency: 'USD',
            amount: '1234567890123.45',
            accountId: yen.id,
            creditedAmount: '1000',
          }));
    await route.fulfill({ response, json });
  });
  return { state, rub: rub.id, btc: btc.id, yen: yen.id, long };
}
