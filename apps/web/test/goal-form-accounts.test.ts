import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import type { AccountDto } from '@magermoney/contracts';
import { IDEMPOTENCY_KEY_HEADER } from '@magermoney/contracts';
import { RouterView } from 'vue-router';
import AssetFormPage from '../src/modules/assets/ui/AssetFormPage.vue';
import GoalFormPage from '../src/modules/goals/ui/GoalFormPage.vue';
import GoalPage from '../src/modules/goals/ui/GoalPage.vue';
import { amountsSwitch, screen, stillClock } from './fixtures/hidden-amounts.js';
import { sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';

/**
 * A new goal takes its accounts with it (Q-11): including shared ones, all in one
 * request, and what they hold is counted on the very next screen.
 */
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { ...actual, useToast: () => ({ toast }) };
});

const GOAL = '11111111-1111-4111-8111-111111111111';
const OTHER = '99999999-9999-4999-8999-999999999999';
const [A, B, TAKEN, OLD] = ['2', '3', '4', '5'].map(
  (n) => `${n.repeat(8)}-2222-4222-8222-222222222222`,
) as [string, string, string, string];
const goalDto = (over: object = {}) => ({
  id: GOAL,
  name: 'Отпуск',
  icon: null,
  color: null,
  targetAmount: '5000',
  currency: 'EUR',
  targetDate: null,
  achievedAt: null,
  archivedAt: null,
  sortOrder: 0,
  ...over,
});

let accounts: AccountDto[];
let goals: ReturnType<typeof goalDto>[];
/** Every POST /goals: what was sent and under which key. */
let sent: { body: Record<string, unknown>; key: string | null }[];
/** How the server meets each one, in turn; then it makes the goal. */
let answers: ((make: () => Response) => Response)[];
/** Reads of the accounts fail, once this is set. */
let stuck: boolean;

const make = (body: Record<string, unknown>) => {
  const { accountIds = [], ...fields } = body as { accountIds?: string[] };
  if (!goals.some((g) => g.id === GOAL)) goals.push(goalDto(fields));
  accounts = accounts.map((a) => (accountIds.includes(a.id) ? { ...a, goalId: GOAL } : a));
  return json(
    goals.find((g) => g.id === GOAL)!,
    201,
  );
};
const api = () => {
  return apiOf((path, init) => {
    if (path === '/goals' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      sent.push({ body, key: new Headers(init.headers).get(IDEMPOTENCY_KEY_HEADER) });
      const answer = answers.shift();
      return answer ? answer(() => make(body)) : make(body);
    }
    if (path === '/goals') return json(goals);
    if (path === '/accounts')
      return stuck ? json({ code: 'internal', message: '' }, 500) : json(accounts);
    return undefined;
  });
};

let mounted: VueWrapper | undefined;
const body = () => new DOMWrapper(document.body);
const get = (id: string) => body().get(`[data-testid="${id}"]`);
const find = (id: string) => body().find(`[data-testid="${id}"]`);
const box = (id: string) => get(`goal-account-${id}`).element as HTMLInputElement;
const settle = async () => {
  for (let i = 0; i < 6; i++) await flushPromises();
};
async function open(at = '/goals/new') {
  const { wrapper, router } = await mountAt(GoalFormPage, at, api());
  mounted = wrapper;
  await settle();
  return router;
}
const fill = async () => {
  await get('goal-name').get('input').setValue('Отпуск');
  await get('goal-target').get('input').setValue('5000');
};
const pick = async (...ids: string[]) => {
  await get('goal-accounts').get('button').trigger('click');
  await settle();
  for (const id of ids) await get(`goal-account-${id}`).setValue(!box(id).checked);
  await get('goal-accounts-done').trigger('click');
  await settle();
};
const submit = async () => {
  await get('goal-form').trigger('submit');
  await settle();
};

beforeEach(() => {
  amountsSwitch(false);
  accounts = [
    acc(TAKEN, 'EUR', { name: 'Занятый', goalId: OTHER }),
    acc(A, 'EUR', { name: 'Копилка', balance: '1200' }),
    acc(OLD, 'EUR', { name: 'Старый', archivedAt: '2026-01-01T00:00:00.000Z' }),
    acc(B, 'EUR', { name: 'Вклад', balance: '300' }),
  ] as AccountDto[];
  goals = [goalDto({ id: OTHER, name: 'Машина' })];
  sent = [];
  answers = [];
  stuck = false;
});
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  document.body.innerHTML = '';
});

describe('the accounts of a new goal', () => {
  it('offers the free ones first, names the other goals, and leaves out the archive', async () => {
    await open();
    expect(get('goal-accounts').text()).toContain('Не выбраны');
    await get('goal-accounts').get('button').trigger('click');
    await settle();
    const rows = get('goal-accounts-sheet').findAll('li');
    expect(rows.map((r) => r.get('span.font-medium').text())).toEqual([
      'Копилка',
      'Вклад',
      'Занятый',
    ]);
    expect([A, B, TAKEN].map((id) => box(id).disabled)).toEqual([false, false, false]);
    expect(rows[2]!.text()).toContain('Уже привязан к цели «Машина»');
    expect(rows[0]!.text()).not.toContain('Уже привязан к цели');
  });

  it('sends the chosen ones with the goal, once, and names them in the field', async () => {
    await open();
    await fill();
    await pick(A, B);
    expect(get('goal-accounts').text()).toContain('Копилка, Вклад');
    expect(get('goal-accounts').get('button').attributes('aria-label')).toBe(
      'Счета, необязательно: Копилка, Вклад',
    );
    await pick(B);
    expect(get('goal-accounts').text()).not.toContain('Вклад');
    await submit();
    expect(sent.map((s) => s.body)).toMatchObject([{ name: 'Отпуск', accountIds: [A] }]);
  });

  it('makes a goal with none chosen just the same', async () => {
    const router = await open();
    await fill();
    await submit();
    expect(sent.map((s) => s.body)).toMatchObject([{ accountIds: [] }]);
    expect(router.currentRoute.value.path).toBe(`/goals/${GOAL}`);
  });

  it('is not asked of a goal that exists: its own screen has them', async () => {
    await open(`/goals/${OTHER}/edit`);
    expect(find('goal-form').exists()).toBe(true);
    expect(find('goal-accounts').exists()).toBe(false);
  });

  it('says why there is nothing to choose', async () => {
    accounts = accounts.filter((a) => a.id === TAKEN);
    await open();
    await get('goal-accounts').get('button').trigger('click');
    await settle();
    expect(get('goal-accounts-none').text()).toContain('Все счета уже привязаны к другим целям');
    mounted!.unmount();
    document.body.innerHTML = '';
    accounts = [];
    await open();
    await get('goal-accounts').get('button').trigger('click');
    await settle();
    expect(get('goal-accounts-none').text()).toContain('Счетов пока нет');
  });

  it('shows the same page whatever the accounts hold while amounts are hidden', async () => {
    stillClock();
    amountsSwitch(true);
    const pages: string[] = [];
    for (const balance of ['1200', '-7', null]) {
      accounts = accounts.map((a) => (a.id === A ? { ...a, balance } : a));
      await open();
      await get('goal-accounts').get('button').trigger('click');
      await settle();
      pages.push(screen());
      mounted!.unmount();
      mounted = undefined;
      document.body.innerHTML = '';
    }
    expect(pages[0]).toContain('Копилка');
    expect(pages[1]).toBe(pages[0]);
    expect(pages[2]).toBe(pages[0]);
  });
});

describe('a save that does not go through', () => {
  const refuse = (code: string) => () => json({ code, message: '' }, 409);

  it.each([['account_archived', { archivedAt: '2026-12-01T00:00:00.000Z' }, 'Счёт уже в архиве']])(
    'names the account that is gone by now: %s',
    async (code, change, words) => {
      const router = await open();
      await fill();
      await pick(A, B);
      answers = [
        () => {
          accounts = accounts.map((a) => (a.id === B ? { ...a, ...change } : a)) as AccountDto[];
          return refuse(code)();
        },
      ];
      await submit();
      expect(goals).toHaveLength(1);
      expect(router.currentRoute.value.path).toBe('/goals/new');
      expect(get('form-words').text()).toContain(words);
      expect(get('goal-accounts').text()).toContain('Счёт «Вклад» больше не свободен');
      expect(document.activeElement).toBe(get('goal-accounts').get('button').element);

      // It can be taken off, and the rest goes through as it was written.
      await pick(B);
      expect(get('goal-accounts').text()).not.toContain('больше не свободен');
      await submit();
      expect(sent[1]!.body).toMatchObject({ name: 'Отпуск', accountIds: [A] });
      expect(sent[1]!.key).not.toBe(sent[0]!.key);
      expect(router.currentRoute.value.path).toBe(`/goals/${GOAL}`);
    },
  );

  const missing = () => json({ code: 'NOT_FOUND', message: 'account not found' }, 404);
  const deleted = 'Счёт «Вклад» удалён. Уберите его или выберите другой';

  it('names the account that was deleted meanwhile, and makes no goal without it', async () => {
    const router = await open();
    await fill();
    await pick(A, B);
    answers = [
      () => {
        accounts = accounts.filter((a) => a.id !== B);
        return missing();
      },
    ];
    await submit();
    expect(get('goal-accounts').text()).toContain('Копилка, Вклад');
    expect(get('goal-accounts').text()).toContain(deleted);
    expect(get('form-words').text()).not.toContain('Цель не сохранилась');
    expect(document.activeElement).toBe(get('goal-accounts').get('button').element);

    // Pressed again, nothing goes out: which accounts it is saved on is the person's to say.
    await submit();
    expect(sent).toHaveLength(1);
    expect(goals).toHaveLength(1);
    expect(document.activeElement).toBe(get('goal-accounts').get('button').element);

    await get('goal-accounts').get('button').trigger('click');
    await settle();
    const row = get('goal-accounts-sheet')
      .findAll('li')
      .find((li) => li.text().includes('Вклад'))!;
    expect(row.text()).toContain('Счёт удалён');
    expect(row.text()).not.toContain('300');
    await get(`goal-account-${B}`).setValue(false);
    await get('goal-accounts-done').trigger('click');
    await settle();
    expect(get('goal-accounts').text()).toContain('Копилка');
    expect(get('goal-accounts').text()).not.toContain('Вклад');
    await submit();
    expect(sent[1]!.body).toMatchObject({ accountIds: [A] });
    expect(router.currentRoute.value.path).toBe(`/goals/${GOAL}`);
  });

  it('says it before the save too, once the list has come without the account', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mounted = (await mountAt(GoalFormPage, '/goals/new', api(), {}, true, client)).wrapper;
    await settle();
    await fill();
    await pick(B);
    accounts = accounts.filter((a) => a.id !== B);
    await client.invalidateQueries();
    await settle();
    expect(get('goal-accounts').text()).toContain(deleted);
    await submit();
    expect(sent).toEqual([]);
  });

  it('asks for the same accounts again when the list did not come after the refusal', async () => {
    await open();
    await fill();
    await pick(B);
    answers = [
      () => {
        stuck = true;
        return missing();
      },
      missing,
    ];
    await submit();
    expect(get('form-words').text()).toContain('Цель не сохранилась');
    await submit();
    expect(sent.map((s) => s.body.accountIds)).toEqual([[B], [B]]);
    expect(goals).toHaveLength(1);
  });

  it('goes out again under the same key when only the answer was lost', async () => {
    const router = await open();
    await fill();
    await pick(A);
    answers = [
      (land) => {
        land();
        throw new TypeError('Failed to fetch');
      },
    ];
    await submit();
    /* The goal is there by now and holds the account, which is no reason to stop the person. */
    expect(accounts.find((a) => a.id === A)!.goalId).toBe(GOAL);
    expect(router.currentRoute.value.path).toBe('/goals/new');
    expect(get('goal-accounts').text()).not.toContain('больше не свободен');
    expect(get('goal-accounts').text()).toContain('Копилка');

    await submit();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(goals.filter((g) => g.id === GOAL)).toHaveLength(1);
    expect(router.currentRoute.value.path).toBe(`/goals/${GOAL}`);
  });
});

it('counts what the accounts hold on the next screen, even where the accounts could not be read again', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { wrapper, router } = await mountAt(
    { components: { RouterView }, template: '<RouterView />' },
    '/goals/new',
    api(),
    {},
    false,
    client,
  );
  mounted = wrapper;
  router.addRoute({ path: '/goals/new', name: 'goal-new', component: GoalFormPage });
  router.addRoute({ path: '/goals/:id', name: 'goal', component: GoalPage });
  await router.push('/');
  await router.push('/goals/new');
  await settle();
  await fill();
  await pick(A, B);
  answers = [
    (land) => {
      stuck = true;
      return land();
    },
  ];
  await submit();
  expect(router.currentRoute.value.path).toBe(`/goals/${GOAL}`);
  expect(get('goal-funded').text().replace(/\s/g, ' ')).toContain('1 500');
  expect(find('goal-no-accounts').exists()).toBe(false);
});

it.each([
  ['goal', GoalFormPage, '/goals/new'],
  ['asset', AssetFormPage, '/assets/new'],
] as const)('says in words what the disc beside the name of a new %s is', async (_, form, at) => {
  const { wrapper } = await mountAt(form, at, api());
  mounted = wrapper;
  await settle();
  const disc = get('mark-open');
  expect(disc.text()).toContain('Значок');
  // The name read aloud holds the word that is seen.
  expect(disc.attributes('aria-label')!.toLowerCase()).toContain('значок');
});

it('confirms the occupants seen when sharing an account', async () => {
  await open();
  await fill();
  await pick(TAKEN);
  expect(get('goal-preview').text()).toContain('Машина');
  await submit();
  expect(sent[0]!.body).toMatchObject({ accountIds: [TAKEN], sharedWith: { [TAKEN]: [OTHER] } });
});

it('explains an unknown share when a goal ahead of it loses its source', async () => {
  goals = [
    goalDto({
      id: OTHER,
      name: 'Первая',
      targetRule: { kind: 'income', sourceId: B, percent: '10' },
    }),
    goalDto({ sortOrder: 1 }),
  ];
  accounts = [
    acc(A, 'EUR', { balance: '900', goalId: OTHER, goalIds: [GOAL, OTHER] }),
  ] as AccountDto[];
  const { wrapper } = await mountAt(GoalPage, '/goals/' + GOAL, api());
  mounted = wrapper;
  await settle();
  expect(get('goal-unavailable').text()).toContain('Пока нельзя разделить');
  expect(get('goal-unavailable').get('a').attributes('href')).toContain(OTHER);
  expect(find('goal-funded').exists()).toBe(false);
  expect(find('goal-verdict').exists()).toBe(false);
});

it('does not use the fixed snapshot when the plan has no conversion rate', async () => {
  goals = [
    goalDto({
      currency: 'RUB',
      targetAmount: '98765',
      targetRule: { kind: 'expenses', months: 3 },
    }),
  ];
  const { wrapper } = await mountAt(
    GoalPage,
    '/goals/' + GOAL,
    apiOf((p) => {
      if (p === '/goals') return json(goals);
      if (p === '/budgets')
        return json([
          {
            id: B,
            icon: null,
            name: 'Еда',
            monthlyLimit: '50',
            currency: 'USD',
            activeFrom: '2020-01-01',
            activeTo: null,
          },
        ]);
      return undefined;
    }),
  );
  mounted = wrapper;
  await settle();
  expect(get('goal-unavailable').text()).toContain('не хватает курса');
  expect(find('goal-of').exists()).toBe(false);
});

it('renames without requiring the missing source again', async () => {
  goals = [goalDto({ targetRule: { kind: 'income', sourceId: OTHER, percent: '10' } })];
  const sent: object[] = [];
  const { wrapper } = await mountAt(
    GoalFormPage,
    '/goals/' + GOAL + '/edit',
    apiOf((p, i) => {
      if (p === '/goals') return json(goals);
      if (p === '/goals/' + GOAL && i?.method === 'PATCH') {
        sent.push(JSON.parse(String(i.body)));
        return json(goals[0]);
      }
      return undefined;
    }),
  );
  mounted = wrapper;
  await settle();
  await get('goal-name').get('input').setValue('Другое');
  await submit();
  expect(sent).toEqual([{ name: 'Другое' }]);
});
it('omits all shares as soon as the amounts are hidden', async () => {
  goals.push(goalDto());
  accounts = [
    acc(A, 'EUR', { goalId: OTHER, goalIds: [OTHER, GOAL], balance: '3000' }),
  ] as AccountDto[];
  const { wrapper } = await mountAt(GoalPage, '/goals/' + GOAL, api(), {}, true);
  mounted = wrapper;
  await settle();
  expect(find('goal-share').exists()).toBe(true);
  amountsSwitch(true);
  await settle();
  expect(find('goal-share').exists()).toBe(false);
  amountsSwitch(false);
});

it('shows the changed split and retries with the new links without losing input', async () => {
  const router = await open();
  await fill();
  await pick(A, B);
  answers = [
    () => {
      accounts = accounts.map((a) => (a.id === B ? { ...a, goalIds: [OTHER], goalId: OTHER } : a));
      return json({ code: 'account_already_linked', message: '' }, 409);
    },
  ];
  await submit();
  expect(get('goal-accounts').text()).toContain(
    'Привязки изменились. Проверьте суммы и нажмите «Создать цель» ещё раз.',
  );
  expect(get('goal-preview').text()).toContain('Машина');
  await submit();
  expect(sent[1]!.body).toMatchObject({
    name: 'Отпуск',
    accountIds: [A, B],
    sharedWith: { [B]: [OTHER] },
  });
  expect(router.currentRoute.value.path).toBe('/goals/' + GOAL);
});

it('offers only personal sources in the annual take-home picker', async () => {
  const personal = { ...sourceDto, activeFrom: '2020-01-01', separate: false };
  const separate = { ...personal, id: OTHER, name: 'Other', separate: true, isPrimary: false };
  const { wrapper } = await mountAt(
    GoalFormPage,
    '/goals/new',
    apiOf((path) => (path === '/income-sources' ? json([personal, separate]) : undefined)),
  );
  mounted = wrapper;
  await settle();
  await get('goal-mode').get('select').setValue('income');
  await settle();
  const options = get('goal-source')
    .findAll('option')
    .map((o) => o.attributes('value'))
    .filter(Boolean);
  expect(options).toEqual([personal.id]);
});

it('summarises each goal once when two selected accounts fund the same goal', async () => {
  accounts = [
    acc(A, 'EUR', { goalId: OTHER, balance: '3500' }),
    acc(B, 'EUR', { goalId: OTHER, balance: '3000' }),
  ] as AccountDto[];
  await open();
  await fill();
  await pick(A, B);
  const lines = get('goal-preview')
    .findAll('p')
    .map((row) => row.text().replace(/\s/g, ' '));
  expect(lines).toEqual([
    'Машина: было € 6 500,00, станет € 5 000,00',
    'Отпуск: было € 0,00, станет € 1 500,00',
  ]);
});
