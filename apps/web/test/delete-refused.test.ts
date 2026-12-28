import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import { QueryClient, onlineManager } from '@tanstack/vue-query';
import type { Component } from 'vue';
import { defaultQueryOptions } from '../src/app/query.js';
import AssetPage from '../src/modules/assets/ui/AssetPage.vue';
import GoalPage from '../src/modules/goals/ui/GoalPage.vue';
import IncomeSourcePage from '../src/modules/income/ui/IncomeSourcePage.vue';
import { sourceDto } from './fixtures/income.js';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';

/**
 * A delete that did not happen. The person has pressed «Удалить» and the
 * question has closed, so the screen has to say at once that the record is
 * still there: with no connection nothing else would tell them for hours.
 */

const said = vi.hoisted(() => [] as (() => string)[]);
/** How long each of them stays; the toaster's own four seconds where it is not said. */
const stays = vi.hoisted(() => [] as (number | undefined)[]);
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  const keep = (text: string | (() => string), options?: { duration?: number }) => {
    stays.push(options?.duration);
    return said.push(typeof text === 'function' ? text : () => text);
  };
  return {
    ...actual,
    useToast: () => ({ toast: Object.assign(keep, { error: keep, success: keep }) }),
  };
});

const ID = '11111111-1111-4111-8111-111111111111';
const VALUATION = '55555555-5555-4555-8555-555555555555';
const goal = {
  id: ID,
  name: 'Машина',
  icon: null,
  color: null,
  targetAmount: '10000',
  currency: 'USD',
  targetDate: null,
  achievedAt: null,
  archivedAt: null,
  sortOrder: 0,
};
const asset = {
  id: ID,
  name: 'Машина',
  icon: null,
  color: null,
  currency: 'USD',
  countsInTotal: true,
  acquiredOn: null,
  purchasePrice: null,
  archivedAt: null,
  value: '30000',
  valuedOn: '2026-09-01',
};
const valuation = { id: VALUATION, assetId: ID, value: '30000', valuedOn: '2026-09-01' };

const DELETES: [string, Component, string, string, string][] = [
  [
    'a goal',
    GoalPage,
    `/goals/${ID}`,
    'goal-delete',
    'Цель не удалена, всё осталось как было. Попробуйте ещё раз.',
  ],
  [
    'an asset',
    AssetPage,
    `/assets/${ID}`,
    'asset-delete',
    'Актив не удалён, всё осталось как было. Попробуйте ещё раз.',
  ],
  [
    'a valuation of an asset',
    AssetPage,
    `/assets/${ID}`,
    `valuation-remove-${VALUATION}`,
    'Оценка не удалена, всё осталось как было. Попробуйте ещё раз.',
  ],
  [
    'an income source',
    IncomeSourcePage,
    `/plan/income/${sourceDto.id}`,
    'source-delete',
    'Источник не удалён, всё осталось как было. Попробуйте ещё раз.',
  ],
];

/** It is a valuation that goes, and its asset stays. */
let byItself: boolean;
/** The server has deleted the record, whether or not it could say so. */
let gone: boolean;
const reads = (p: string) => {
  if (p === '/goals') return json(gone ? [] : [goal]);
  if (p === '/assets') return json(gone && !byItself ? [] : [asset]);
  if (p === `/assets/${ID}/valuations`) return json(gone ? [] : [valuation]);
  if (p === '/income-sources') return json(gone ? [] : [sourceDto]);
  return undefined;
};
const settle = async () => {
  for (let i = 0; i < 6; i++) await flushPromises();
};

/** The app's own client: whether a read waits for a connection is its policy. */
let client: QueryClient;
beforeEach(() => {
  said.length = 0;
  stays.length = 0;
  gone = false;
  client = new QueryClient({
    defaultOptions: {
      ...defaultQueryOptions,
      mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
    },
  });
  client.mount();
});
afterEach(() => {
  onlineManager.setOnline(true);
  client.unmount();
});

describe.each(DELETES)('%s that could not be deleted', (_what, screen, at, button, refused) => {
  const press = async (send: (nth: number) => Response) => {
    let sent = 0;
    byItself = button.startsWith('valuation');
    const { wrapper, router } = await mountAt(
      screen,
      at,
      async (p, init) => {
        const method = init?.method ?? 'GET';
        if (!onlineManager.isOnline()) {
          sent += method === 'GET' ? 0 : 1;
          throw new TypeError('Failed to fetch');
        }
        if (method !== 'GET') {
          sent += 1;
          return send(sent);
        }
        return apiOf(reads)(p, init);
      },
      {},
      true,
      client,
    );
    await settle();
    const open = wrapper.get<HTMLButtonElement>(`[data-testid="${button}"]`);
    open.element.focus();
    await open.trigger('click');
    await settle();
    return { wrapper, router, open, sent: () => sent };
  };
  const confirm = async () => {
    const actions = new DOMWrapper(document.body).findAll('[role="alertdialog"] button');
    await actions.at(-1)!.trigger('click');
    await settle();
  };

  it('says at once that there is no connection and that it is still there', async () => {
    const { wrapper, router, open } = await press(() => json(null));
    onlineManager.setOnline(false);
    await confirm();

    expect(said.map((text) => text())).toEqual(['Нет связи. Удаления не было, запись на месте.']);
    expect(router.currentRoute.value.fullPath).toBe(at);
    expect(open.element.disabled).toBe(false);
    expect(document.activeElement).toBe(open.element);
    wrapper.unmount();
  });

  it('says it was not deleted when the server refuses, and not that a list did not load', async () => {
    const { wrapper, router, open, sent } = await press(() =>
      json({ code: 'INTERNAL', message: 'boom' }, 500),
    );
    await confirm();

    expect(sent()).toBe(1);
    expect(said.map((text) => text())).toEqual([refused]);
    expect(stays).toEqual([undefined]);
    expect(router.currentRoute.value.fullPath).toBe(at);
    expect(open.element.disabled).toBe(false);
    expect(document.activeElement).toBe(open.element);
    wrapper.unmount();
  });

  /** The question answered, and every attempt at it over. */
  const confirmAndWait = async (sent: () => number, attempts: number) => {
    await confirm();
    await vi.waitFor(() => expect(sent()).toBe(attempts));
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await settle();
    expect(sent()).toBe(attempts);
  };
  const lost = (): never => {
    throw new TypeError('Failed to fetch');
  };
  const missing = () => json({ code: 'NOT_FOUND', message: '' }, 404);
  const UNKNOWN =
    'Ответ не пришёл, и мы не знаем, удалена ли запись. Проверьте её, когда появится связь.';

  it.each([
    ['somebody else had deleted it', 1],
    ['the answer to the first try was lost', 2],
  ])('is deleted when the server no longer has it: %s', async (_why, attempts) => {
    const { wrapper, router, open, sent } = await press((nth) => {
      gone = true;
      return nth < attempts ? lost() : missing();
    });
    await confirmAndWait(sent, attempts);

    expect(
      said.map((text) => text()).filter((text) => !/ удален[а]?$| удалён$/.test(text)),
    ).toEqual([]);
    if (byItself) expect(document.body.contains(open.element)).toBe(false);
    else expect(router.currentRoute.value.fullPath).not.toBe(at);
    wrapper.unmount();
  });

  it.each<[string, number, (nth: number) => Response]>([
    ['no answer came at all', 4, lost],
    [
      'the connection went after the first try',
      2,
      (nth) => {
        if (nth === 1) setTimeout(() => onlineManager.setOnline(false), 0);
        return lost();
      },
    ],
    [
      'the server failed after an answer was lost',
      4,
      (nth) => (nth === 1 ? lost() : json({}, 500)),
    ],
    ['something on the way gave up waiting', 4, () => json({}, 504)],
    ['something failed in place of the API', 4, () => json({}, 500)],
  ])('says it does not know when %s', async (_why, attempts, answer) => {
    const { wrapper, router, open, sent } = await press(answer);
    if (attempts === 2) {
      await confirm();
      await vi.waitFor(() => expect(said).toHaveLength(1));
      await settle();
    } else await confirmAndWait(sent, attempts);

    expect(said.map((text) => text())).toEqual([UNKNOWN]);
    /* With no connection nothing is said after it. */
    expect(stays).toEqual([10_000]);
    expect(router.currentRoute.value.fullPath).toBe(at);
    expect(open.element.disabled).toBe(false);
    wrapper.unmount();
  });

  it('is still there when the server refuses it after a lost answer', async () => {
    const { wrapper, sent } = await press((nth) =>
      nth === 1 ? lost() : json({ code: 'SOME_REASON', message: '' }, 409),
    );
    await confirmAndWait(sent, 2);
    expect(said.map((text) => text())).toEqual([refused]);
    wrapper.unmount();
  });
});
