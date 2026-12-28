import { afterEach, expect, it } from 'vitest';
import { createSender, makeRecord } from '../src/index.js';
import { receiver, type Manner } from './support/receiver.js';
import { EVERYTHING, leaksIn, SECRETS } from './support/secrets.js';

const at = Date.UTC(2026, 11, 28, 10, 0, 0);
const record = makeRecord(
  { app: 'api', release: 'e1489747', environment: 'test' },
  { error: new Error(EVERYTHING), at, route: '/accounts/:id' },
);

let service: Awaited<ReturnType<typeof receiver>> | undefined;
const stand = async (manner?: Manner) => (service = await receiver(manner));
afterEach(async () => {
  await service?.close();
  service = undefined;
});

it('sends one report, and its bytes hold nothing private', async () => {
  const { dsn, text, events, requests } = await stand();
  await createSender(dsn)!(record);
  expect(requests()).toBe(1);
  expect(events()).toMatchObject([{ release: 'e1489747', transaction: '/accounts/:id' }]);
  expect(leaksIn(text())).toEqual([]);
  expect(text()).not.toContain('ip_address');
});

it('sends as many at once as an app may tell of', async () => {
  const { dsn, requests } = await stand();
  const send = createSender(dsn)!;
  await Promise.all(Array.from({ length: 30 }, () => send(record)));
  expect(requests()).toBe(30);
});

it('is no sender without an address, or with one that is not', () => {
  for (const dsn of [undefined, '', '  ', 'nonsense']) expect(createSender(dsn)).toBeUndefined();
});

it.each(['refuses', 'limits', 'drops', 'silent'] as const)(
  'settles quietly when the service %s',
  async (manner) => {
    const { dsn, requests } = await stand(manner);
    await expect(createSender(dsn, { timeout: 200 })!(record)).resolves.toBeUndefined();
    expect(requests()).toBe(1);
  },
);

it('settles quietly when nobody is there', async () => {
  const { dsn } = await stand();
  await service!.close();
  await expect(createSender(dsn)!(record)).resolves.toBeUndefined();
});

it('sends nothing more while the service asks it not to', async () => {
  const { dsn, requests } = await stand('limits');
  const send = createSender(dsn)!;
  await send(record);
  await send(record);
  expect(requests()).toBe(1);
});

it('sees what it is meant to see', async () => {
  // The receiver keeps headers and addresses as well: a leak there would be found.
  const { dsn, text } = await stand();
  const { port } = new URL(dsn);
  await fetch(`http://localhost:${port}/?q=${encodeURIComponent(SECRETS.account)}`, {
    method: 'POST',
    headers: { 'x-forwarded-for': SECRETS.ip },
    body: SECRETS.token,
  });
  expect(leaksIn(text())).toEqual(['account', 'token', 'ip']);
});
