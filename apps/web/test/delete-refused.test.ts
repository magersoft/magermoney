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
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  const keep = (text: string | (() => string)) =>
    said.push(typeof text === 'function' ? text : () => text);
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

const reads = (p: string) => {
  if (p === '/goals') return json([goal]);
  if (p === '/assets') return json([asset]);
  if (p === `/assets/${ID}/valuations`) return json([valuation]);
  if (p === '/income-sources') return json([sourceDto]);
  return undefined;
};
const settle = async () => {
  for (let i = 0; i < 6; i++) await flushPromises();
};

/** The app's own client: whether a read waits for a connection is its policy. */
let client: QueryClient;
beforeEach(() => {
  said.length = 0;
  client = new QueryClient({ defaultOptions: defaultQueryOptions });
  client.mount();
});
afterEach(() => {
  onlineManager.setOnline(true);
  client.unmount();
});

describe.each(DELETES)('%s that could not be deleted', (_what, screen, at, button, refused) => {
  const press = async (send: () => Response) => {
    let sent = 0;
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
          return send();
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
      json({ error: { code: 'internal', message: 'boom' } }, 500),
    );
    await confirm();

    expect(sent()).toBe(1);
    expect(said.map((text) => text())).toEqual([refused]);
    expect(router.currentRoute.value.fullPath).toBe(at);
    expect(open.element.disabled).toBe(false);
    expect(document.activeElement).toBe(open.element);
    wrapper.unmount();
  });
});
