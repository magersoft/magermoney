import { describe, expect, it } from 'vitest';
import { FixedClock } from '@magermoney/domain';
import type {
  AccountDto,
  AssetDto,
  InflowDto,
  SnapshotDto,
  TransferDto,
} from '@magermoney/contracts';
import { createApp } from '../src/app.js';
import { memoryRepos, testDeps } from './helpers/deps.js';
import { authed, SECRET } from './helpers/http.js';

/** November can be closed, and pay of the same day comes before the close or after it. */
const NOW = new Date('2026-12-10T10:00:00.000Z');
const ON = '2026-12-10';

async function setup(now = NOW) {
  const app = createApp(
    testDeps({ jwtSecret: SECRET, clock: new FixedClock(now), repos: memoryRepos() }),
  );
  const send = async <T>(
    method: Parameters<typeof authed>[1],
    path: string,
    body?: object,
    status = 201,
  ): Promise<T> => {
    const res = await authed(app, method, path, body);
    const text = await res.text();
    expect(res.status, text).toBe(status);
    return JSON.parse(text) as T;
  };
  const account = (name: string, amount?: string) =>
    send<AccountDto>('POST', '/accounts', {
      name,
      bank: 'Bank',
      country: 'DE',
      currency: 'USD',
      kind: 'bank_account',
      isSpending: true,
      ...(amount && { openingBalance: { amount } }),
    });
  const card = await account('Card', '1000');
  const source = await send<{ id: string }>('POST', '/income-sources', {
    name: 'Salary',
    grossAmount: '3000',
    currency: 'USD',
    payDays: [],
  });
  return {
    send,
    account,
    card,
    close: (more = {}) => send<SnapshotDto>('POST', '/snapshots', { month: '2026-11', ...more }),
    inflow: (more = {}) =>
      send<InflowDto>('POST', '/inflows', {
        incomeSourceId: source.id,
        amount: '3000',
        receivedOn: ON,
        ...more,
      }),
  };
}

describe('the order things were written in', () => {
  it('is told for a close, an Inflow, a Transfer and an Asset of one day', async () => {
    const { send, account, card, close, inflow } = await setup();
    const other = await account('Other', '0');
    const transfer = () =>
      send<TransferDto>('POST', '/transfers', {
        fromAccountId: card.id,
        toAccountId: other.id,
        amountSent: '1',
      });
    const asset = () =>
      send<AssetDto>('POST', '/assets', {
        name: 'Bike',
        currency: 'USD',
        acquiredOn: ON,
        purchasePrice: '10',
      });
    const before = [await inflow(), await transfer(), await asset()];
    const { takenAt } = await close();
    const after = [await inflow({ accountId: card.id }), await transfer(), await asset()];
    for (const x of before) expect(x.createdAt! < takenAt!).toBe(true);
    for (const x of after) expect(x.createdAt! > takenAt!).toBe(true);
    // The lists say the same as the answers to the writes.
    const listed = [
      ...(await send<InflowDto[]>('GET', '/inflows', undefined, 200)),
      ...(await send<TransferDto[]>('GET', '/transfers', undefined, 200)),
      ...(await send<AssetDto[]>('GET', '/assets', undefined, 200)),
    ];
    const at = (list: { id: string; createdAt?: string | undefined }[]) =>
      Object.fromEntries(list.map((x) => [x.id, x.createdAt]));
    expect(at(listed)).toEqual(at([...before, ...after]));
    const [snapshot] = await send<SnapshotDto[]>('GET', '/snapshots', undefined, 200);
    expect(snapshot!.takenAt).toBe(takenAt);
  });

  it('is not moved by an edit, and a retake is a close of its own', async () => {
    const { send, card, close, inflow } = await setup();
    const { id, takenAt } = await close();
    const pay = await inflow({ accountId: card.id });
    const edited = await send<InflowDto>('PATCH', `/inflows/${pay.id}`, { amount: '3100' }, 200);
    expect(edited.createdAt).toBe(pay.createdAt);
    const again = await send<SnapshotDto>('POST', `/snapshots/${id}/retake`, { comment: 'x' }, 200);
    expect(again.takenAt! > pay.createdAt!).toBe(true);
    expect(again.takenAt! > takenAt!).toBe(true);
  });

  it('comes with the first balance an Account was given', async () => {
    const { send, account, card } = await setup();
    const empty = await account('Empty');
    expect(empty.firstBalance).toBeNull();
    expect(card.firstBalance).toMatchObject({ amount: '1000' });
    await send('POST', `/accounts/${card.id}/balances`, { amount: '400' });
    const list = await send<AccountDto[]>('GET', '/accounts', undefined, 200);
    expect(list.find((a) => a.id === card.id)).toMatchObject({
      balance: '400',
      firstBalance: card.firstBalance,
    });
  });
});

describe('the day where the person is', () => {
  /** Half past one in the morning of the 11th three hours east of Greenwich. */
  const EAST = new Date('2026-12-10T22:30:00.000Z');
  /** Eight in the evening of the 9th five hours west of it. */
  const WEST = new Date('2026-12-10T01:00:00.000Z');

  it('dates an Inflow, though in Greenwich that day has not begun', async () => {
    const { send, card, inflow } = await setup(EAST);
    const pay = await inflow({ receivedOn: '2026-12-11', accountId: card.id });
    expect(pay.receivedOn).toBe('2026-12-11');
    const list = await send<AccountDto[]>('GET', '/accounts', undefined, 200);
    // The balance it is on is of now, and never of a moment that has not come.
    expect(list[0]).toMatchObject({ balance: '4000', balanceRecordedAt: EAST.toISOString() });
  });

  it('is refused once it has begun nowhere', async () => {
    const { card, send } = await setup(EAST);
    const sources = await send<{ id: string }[]>('GET', '/income-sources', undefined, 200);
    const body = { incomeSourceId: sources[0]!.id, amount: '1', receivedOn: '2026-12-12' };
    const refused = await send<{ error: { code: string } }>('POST', '/inflows', body, 400);
    expect(JSON.stringify(refused)).toContain('received_in_future');
    expect(card.balance).toBe('1000');
  });

  it('credits the evening of a day that is over in Greenwich on top of a balance written since', async () => {
    const { send, card, inflow } = await setup(WEST);
    await inflow({ receivedOn: '2026-12-09', accountId: card.id });
    const list = await send<AccountDto[]>('GET', '/accounts', undefined, 200);
    expect(list[0]!.balance).toBe('4000');
  });

  it('is the day of a close and of a retake', async () => {
    const { send, close } = await setup(EAST);
    const closed = await close({ closedOn: '2026-12-11' });
    expect(closed.takenOn).toBe('2026-12-11');
    const again = await send<SnapshotDto>(
      'POST',
      `/snapshots/${closed.id}/retake`,
      { comment: 'x', closedOn: '2026-12-11' },
      200,
    );
    expect(again.takenOn).toBe('2026-12-11');
  });

  it('closes the month that is over there, and takes no day that is nowhere', async () => {
    const newYear = new Date('2026-11-30T22:30:00.000Z');
    const { close, send } = await setup(newYear);
    await send('POST', '/snapshots', { month: '2026-11' }, 409);
    await send('POST', '/snapshots', { month: '2026-11', closedOn: '2026-12-02' }, 409);
    expect((await close({ closedOn: '2026-12-01' })).takenOn).toBe('2026-12-01');
  });
});
