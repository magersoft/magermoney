import { onlineManager, QueryClient } from '@tanstack/vue-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/shared/api/client.js';
import { connectionOf, receivedAt } from '../src/shared/api/connection.js';

const T0 = new Date('2026-12-20T12:40:00').getTime();
const KEY = ['accounts'];
let qc: QueryClient;

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  qc = new QueryClient({
    defaultOptions: { queries: { retry: false, networkMode: 'offlineFirst' } },
  });
});
afterEach(() => {
  onlineManager.setOnline(true);
  qc.clear();
  vi.useRealTimers();
});

const answer = (data: unknown, key: string[] = KEY) =>
  qc.fetchQuery({ queryKey: key, queryFn: () => Promise.resolve(data) });
const fail = (error: Error, key: string[] = KEY) =>
  qc.fetchQuery({ queryKey: key, queryFn: () => Promise.reject(error) }).catch(() => undefined);
const queryAt = (key: string[] = KEY) => qc.getQueryCache().find({ queryKey: key })!;

describe('what the connection is', () => {
  it('is online until something says otherwise, and offline when the device says so', () => {
    const connection = connectionOf(qc);
    expect(connection.value).toBe('online');
    onlineManager.setOnline(false);
    expect(connection.value).toBe('offline');
    onlineManager.setOnline(true);
    expect(connection.value).toBe('online');
  });

  it.each([
    ['a request that never arrived', new TypeError('Failed to fetch')],
    ['a gateway with nothing behind it', new ApiError(502, 'x', 'x')],
    ['a service that is down', new ApiError(503, 'x', 'x')],
    ['a gateway that gave up waiting', new ApiError(504, 'x', 'x')],
  ])('says the server is silent after %s, and takes it back at the first answer', async (_, e) => {
    const connection = connectionOf(qc);
    await fail(e);
    expect(connection.value).toBe('unreachable');
    await answer([]);
    expect(connection.value).toBe('online');
  });

  it.each([400, 401, 404, 429, 500])('hears a refusal with %i as an answer', async (status) => {
    const connection = connectionOf(qc);
    await fail(new TypeError('Failed to fetch'));
    await fail(new ApiError(status, 'x', 'x'));
    expect(connection.value).toBe('online');
  });

  it('does not blame the server for what failed without a network', async () => {
    const connection = connectionOf(qc);
    onlineManager.setOnline(false);
    await fail(new TypeError('Failed to fetch'));
    onlineManager.setOnline(true);
    expect(connection.value).toBe('online');
  });

  /* The line on a drop is of the drop: what was silent before it may well answer after it. */
  it('forgets a silence once the network goes', async () => {
    const connection = connectionOf(qc);
    await fail(new TypeError('Failed to fetch'));
    expect(connection.value).toBe('unreachable');
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    expect(connection.value).toBe('online');
  });

  it('believes an answer over a device that says there is no network', async () => {
    const connection = connectionOf(qc);
    onlineManager.setOnline(false);
    await answer([]);
    expect(connection.value).toBe('online');
    /* The whole app hears it: the parked writes go out, a form can be sent. */
    expect(onlineManager.isOnline()).toBe(true);
  });

  it('does not take an answer asked for before the drop for a network', async () => {
    const connection = connectionOf(qc);
    let come!: (data: unknown) => void;
    const read = qc.fetchQuery({ queryKey: KEY, queryFn: () => new Promise((r) => (come = r)) });
    onlineManager.setOnline(false);
    come([]);
    await read;
    expect(connection.value).toBe('offline');
  });

  it('keeps each client to itself', async () => {
    const other = connectionOf(new QueryClient());
    connectionOf(qc);
    await fail(new TypeError('Failed to fetch'));
    expect(other.value).toBe('online');
  });
});

describe('when an answer was received', () => {
  it('is the time the server gave it, whatever was written over it since', async () => {
    connectionOf(qc);
    await answer(['server']);
    vi.setSystemTime(T0 + 60_000);
    qc.setQueryData(KEY, ['typed here']);
    expect(queryAt().state.dataUpdatedAt).toBe(T0 + 60_000);
    expect(receivedAt(qc, queryAt())).toBe(T0);
  });

  it('moves with the next answer and stays at a refusal', async () => {
    connectionOf(qc);
    await answer([1]);
    vi.setSystemTime(T0 + 1000);
    await answer([2]);
    vi.setSystemTime(T0 + 2000);
    await fail(new ApiError(500, 'x', 'x'));
    expect(receivedAt(qc, queryAt())).toBe(T0 + 1000);
  });

  /* Nobody watches the times: TanStack would collect them in minutes, before the answers. */
  it('is kept for as long as the answer is', async () => {
    qc.setDefaultOptions({ queries: { gcTime: 60 * 60_000 } });
    qc.clear();
    connectionOf(qc);
    qc.setQueryDefaults(KEY, { gcTime: 24 * 60 * 60_000 });
    await answer([1]);
    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000);
    expect(receivedAt(qc, queryAt())).toBe(T0);
  });

  it('is unknown for what the server never gave', () => {
    connectionOf(qc);
    qc.setQueryData(KEY, []);
    expect(receivedAt(qc, queryAt())).toBeNull();
  });

  it('goes with the answers when the account changes or signs out', async () => {
    connectionOf(qc);
    await answer([1]);
    qc.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'offline' });
    qc.setQueryData(KEY, []);
    expect(receivedAt(qc, queryAt())).toBeNull();
  });
});
