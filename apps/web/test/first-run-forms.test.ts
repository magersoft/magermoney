import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { onlineManager } from '@tanstack/vue-query';
import type { AccountDto, GoalDto } from '@magermoney/contracts';
import { leaks } from '@magermoney/ui/test/leaks';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { acc, json } from './fixtures/income-mount';

/** TASK-122: the modules' own forms inside the first run, and the way back to the question. */
const device = vi.hoisted(() => ({
  session: null as { access_token: string; user: { id: string; email: string } } | null,
}));
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: device.session }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  }),
}));

const { $, A, at, aWhile, done, fakeServer, openApp, press, sessionOf, settle, tap } =
  await import('./fixtures/first-run-app');

const { useDisplayCurrency } =
  await import('../src/modules/rates/application/use-display-currency.js');
const ID = 'a1111111-1111-4111-8111-111111111111';
const FORMS = {
  accounts: ['account-form', ru.accounts.form.createTitle],
  income: ['source-form', ru.income.form.createTitle],
  goal: ['goal-form', ru.goals.form.newTitle],
  budget: ['budget-form', ru.budgets.form.createTitle],
} as const;

let server: ReturnType<typeof fakeServer>;
let running: Awaited<ReturnType<typeof openApp>>;
let goals: GoalDto[];
let accounts: AccountDto[];
const goalOf = (name: string): GoalDto => ({
  id: ID,
  name,
  icon: null,
  color: null,
  currency: 'EUR',
  targetAmount: '6000',
  targetDate: null,
  achievedAt: null,
  archivedAt: null,
  sortOrder: 0,
});
let written: { method: string; path: string; body: unknown }[];
const here = () => running.router.currentRoute.value.path;
/* A form is a file of its own and may take a while the first time. */
const there = (id: string) => vi.waitFor(() => expect(at(id)).not.toBeNull(), { timeout: 5000 });
const gone = (id: string) => vi.waitFor(() => expect(at(id)).toBeNull(), { timeout: 5000 });
async function type(id: string, value: string) {
  const input = $<HTMLInputElement>(`[data-testid="${id}"] input, input[data-testid="${id}"]`)!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}
async function save() {
  at('form-submit')!.click();
  await settle();
}
async function goTo(path: string) {
  await running.router.push(path);
  await settle();
}

beforeEach(async () => {
  goals = [];
  accounts = [];
  written = [];
  server = fakeServer();
  server.routes = (path, init) => {
    const method = init?.method ?? 'GET';
    if (path === '/accounts' && accounts.length > 0) return json(accounts);
    if (!path.startsWith('/goals')) return undefined;
    if (method === 'GET') return path === '/goals' ? json(goals) : undefined;
    const body = JSON.parse(String(init!.body)) as Partial<GoalDto>;
    written.push({ method, path, body });
    if (method === 'POST') goals = [...goals, goalOf(body.name!)];
    else goals = goals.map((g) => ({ ...g, ...body }));
    return json(goals.at(-1));
  };
  device.session = sessionOf(A);
  onlineManager.setOnline(true);
  running = await openApp({ server });
  await there('step-next');
});
afterEach(async () => {
  await running.close();
  localStorage.removeItem('displayCurrency');
  onlineManager.setOnline(true);
});

describe('a form in the first run', () => {
  it('switches the open draft, its errors and accessible names without revealing amounts', async () => {
    server.routes = (path, init) => {
      if (path !== '/me' || init?.method !== 'PATCH') return undefined;
      Object.assign(server.me, JSON.parse(String(init.body)));
      return json(server.me);
    };
    await goTo('/start/accounts/new');
    await there('form-name');
    const display = useDisplayCurrency();
    display.set('USD');
    await type('form-name', 'Alpha');
    await type('form-opening', '1234,56');
    expect(leaks(document, ['123456'])).not.toEqual([]);
    await save();
    expect(at('account-form')!.textContent).toContain(ru.accounts.form.countryRequired);
    await running.privacy.saveMask(true);
    for (const [locale, words, region] of [
      ['en', en, 'Notifications'],
      ['ru', ru, 'Уведомления'],
    ] as const) {
      await press('segment-' + locale);
      expect(document.documentElement.lang).toBe(locale);
      expect(localStorage.getItem('locale')).toBe(locale);
      expect(at('page-title')?.textContent?.trim()).toBe(words.accounts.form.createTitle);
      expect(at('account-form')!.textContent).toContain(words.accounts.form.countryRequired);
      expect(at('form-opening')!.textContent).toContain(words.privacy.hiddenAmount);
      expect($<HTMLInputElement>('[data-testid="form-name"] input')?.value).toBe('Alpha');
      expect(leaks(document, ['123456'])).toEqual([]);
      expect(display.current.value).toBe('USD');
      expect(at('currency-value')?.textContent?.trim()).toBe('EUR');
      expect
        .soft(at('form-spending')?.querySelector('[role=switch]')?.getAttribute('aria-label'))
        .toBe(words.accounts.form.spending);
      expect.soft(at('country-trigger')?.getAttribute('aria-label')).toBeNull();
      expect.soft(at('segment-' + locale)?.lang).toBe(locale);
      expect
        .soft($('section[aria-live="polite"]')?.getAttribute('aria-label'))
        .toBe(region + ' alt+T');
    }
    await running.privacy.saveMask(false);
    await settle();
    expect(
      $<HTMLInputElement>('[data-testid="form-opening"] input')?.value.replace(/\s/g, ''),
    ).toBe('1234,56');
  });

  it('keeps the queued language notice in the current language while offline', async () => {
    const { useToast } = await import('@magermoney/ui');
    const { i18n } = await import('../src/app/i18n.js');
    const { toast } = useToast();
    onTestFinished(() => {
      toast.dismiss();
    });
    server.routes = (path, init) => {
      if (path === '/me' && init?.method === 'PATCH') throw new TypeError('Failed to fetch');
      return undefined;
    };
    onlineManager.setOnline(false);
    await press('segment-en');
    await vi.waitFor(() => expect(document.body.textContent).toContain(en.offline.saved), {
      timeout: 3500,
    });
    i18n.global.locale.value = 'ru';
    await settle();
    expect(document.body.textContent).toContain(ru.offline.saved);
    expect(document.body.textContent).not.toContain(en.offline.saved);
  });

  it.each(Object.entries(FORMS))(
    'is the module’s own on the step «%s», says how far it is and has no skip beside it',
    async (step, [form, title]) => {
      await goTo(`/start/${step}`);
      await press('step-add');
      expect(here()).toBe(`/start/${step}/new`);
      await there(form);
      expect(at('first-run-progress')?.textContent?.trim()).toMatch(/^Шаг \d из 5$/);
      expect(at('page-title')?.textContent?.trim()).toBe(title);
      expect(at('step-add')).toBeNull();
      expect(at('first-run-skip')).toBeNull();
      expect(document.querySelectorAll('main h1')).toHaveLength(1);

      running.router.back();
      await settle();
      expect(here()).toBe(`/start/${step}`);
      expect(at('page-title')?.textContent?.trim()).toBe(ru.firstRun.title);
      expect(at('first-run-skip')).not.toBeNull();
    },
  );

  it('saves one record and comes back to its question, where it stands in the list', async () => {
    await goTo('/start/goal');
    await press('step-add');
    await there('goal-name');
    await type('goal-name', 'Отпуск');
    await type('goal-target', '6000');
    await save();
    await vi.waitFor(() => expect(here()).toBe('/start/goal'));
    expect(written.map((w) => [w.method, w.path])).toEqual([['POST', '/goals']]);
    await there(`entry-${ID}`);
    expect(at(`entry-${ID}`)!.textContent).toContain('Отпуск');
    expect(server.actions()).toEqual(['check']);
  });

  it('makes a goal with the accounts just written down, and says which are still free', async () => {
    const card = 'a2222222-2222-4222-8222-222222222222';
    const free = acc('a3333333-3333-4333-8333-333333333333', 'EUR', { name: 'Наличные' });
    accounts = [acc(card, 'EUR', { name: 'Карта' }), free] as AccountDto[];
    await running.queryClient.invalidateQueries();
    await goTo('/start/goal');
    expect(at('goal-funding')!.textContent).toContain('Карта, Наличные');
    await press('step-add');
    await there('goal-accounts');
    expect(at('quick-add')).toBeNull();
    await type('goal-name', 'Отпуск');
    await type('goal-target', '6000');
    $('[data-testid="goal-accounts"] button')!.click();
    await there(`goal-account-${card}`);
    await press(`goal-account-${card}`);
    await press('goal-accounts-done');
    expect(at('goal-accounts')!.textContent).toContain('Карта');
    accounts = [{ ...accounts[0]!, goalId: ID }, accounts[1]!];
    await save();
    await vi.waitFor(() => expect(here()).toBe('/start/goal'));
    expect(written).toMatchObject([
      { method: 'POST', path: '/goals', body: { name: 'Отпуск', accountIds: [card] } },
    ]);
    await there(`entry-${ID}`);
    expect(at('goal-funding')!.textContent!.trim()).toBe('Свободные счета: Наличные');
  });

  it('does not end the run for a tap too many on the button that saved the form', async () => {
    await goTo('/start/goal');
    await press('step-add');
    await there('goal-name');
    await type('goal-name', 'Отпуск');
    await type('goal-target', '6000');
    await tap('form-submit');
    /* The way out of the whole run comes to where the button was. */
    await vi.waitFor(() => expect(at('first-run-skip')).not.toBeNull(), { interval: 10 });
    await tap('first-run-skip');
    await tap('first-run-skip');
    expect(here()).toBe('/start/goal');
    expect(written).toHaveLength(1);
    await aWhile();
    await tap(`entry-${ID}`);
    expect(here()).toBe(`/start/goal/${ID}/edit`);
  });

  it('is not left for a late word about the end, and nothing is said over it', async () => {
    await goTo('/start/goal');
    let give!: (r: Response) => void;
    server.onboarding = () => new Promise((resolve) => (give = resolve));
    at('first-run-skip')!.click();
    await settle();
    await press('step-add');
    await there('goal-name');
    await type('goal-name', 'Отпуск');
    give(done());
    await settle();
    expect(here()).toBe('/start/goal/new');
    expect(at('form-stay')).toBeNull();
    expect(document.body.textContent).not.toContain(ru.firstRun.again);
    expect($<HTMLInputElement>('[data-testid="goal-name"] input')!.value).toBe('Отпуск');
  });

  it('changes what is there already instead of writing another', async () => {
    goals = [goalOf('Старая')];
    await running.queryClient.invalidateQueries();
    await goTo('/start/goal');
    await there(`entry-${ID}`);
    await press(`entry-${ID}`);
    expect(here()).toBe(`/start/goal/${ID}/edit`);
    await there('goal-name');
    await type('goal-name', 'Новая');
    await save();
    await vi.waitFor(() => expect(here()).toBe('/start/goal'));
    expect(written).toEqual([{ method: 'PATCH', path: `/goals/${ID}`, body: { name: 'Новая' } }]);
  });

  it('asks before what is typed is lost, and leaving writes nothing', async () => {
    await goTo('/start/goal');
    await press('step-add');
    await there('goal-name');
    await type('goal-name', 'Не сохранён');
    running.router.back();
    await settle();
    expect(here()).toBe('/start/goal/new');
    await press('form-stay');
    await gone('form-stay');
    expect($<HTMLInputElement>('[data-testid="goal-name"] input')!.value).toBe('Не сохранён');

    running.router.back();
    await settle();
    await press('form-leave');
    expect(here()).toBe('/start/goal');
    expect(written).toEqual([]);
  });

  it('keeps what is typed when the save does not go through', async () => {
    const usual = server.routes;
    server.routes = (path, init) =>
      init?.method === 'POST' && path === '/goals'
        ? new Response('{}', { status: 500 })
        : usual(path, init);
    await goTo('/start/goal');
    await press('step-add');
    await there('goal-name');
    await type('goal-name', 'Отпуск');
    await type('goal-target', '6000');
    await save();
    expect(here()).toBe('/start/goal/new');
    expect($<HTMLInputElement>('[data-testid="goal-name"] input')!.value).toBe('Отпуск');
    expect($('main [role="alert"]')).not.toBeNull();

    onlineManager.setOnline(false);
    await settle();
    expect(at('form-submit')!.hasAttribute('disabled')).toBe(true);
    expect($<HTMLInputElement>('[data-testid="goal-name"] input')!.value).toBe('Отпуск');
  });

  it('writes one budget on one screen, returns to the question, and opens a fresh form for the next', async () => {
    let budgets: Record<string, unknown>[] = [];
    const posts: unknown[] = [];
    const usual = server.routes;
    server.routes = (path, init) => {
      if (!path.startsWith('/budgets')) return usual(path, init);
      if ((init?.method ?? 'GET') === 'GET') return path === '/budgets' ? json(budgets) : undefined;
      const body = JSON.parse(String(init!.body));
      posts.push(body);
      budgets = [
        ...budgets,
        {
          id: ID.replace(/^a/, posts.length === 1 ? 'a' : 'b'),
          icon: null,
          color: null,
          sortOrder: 0,
          activeTo: null,
          ...body,
        },
      ];
      return json(budgets.at(-1));
    };
    await goTo('/start/budget');
    await press('step-add');
    await there('budget-form');
    expect(at('budget-form')!.textContent).not.toMatch(/Шаг|\d из \d/);
    await tap('budget-chip-groceries');
    await type('budget-limit', '250');
    at('form-submit')!.click();
    at('form-submit')!.click();
    await settle();
    await vi.waitFor(() => expect(here()).toBe('/start/budget'));
    expect(posts).toHaveLength(1);
    await there(`entry-${ID}`);
    await aWhile();
    await press('step-add');
    await there('budget-form');
    expect($<HTMLInputElement>('[data-testid="budget-name"] input')!.value).toBe('');
    expect(at('form-submit')!.hasAttribute('disabled')).toBe(false);
    await type('budget-name', 'Няня');
    running.router.back();
    await settle();
    expect(at('form-stay')).not.toBeNull();
    await press('form-stay');
    await gone('form-stay');
    await type('budget-limit', '90');
    await save();
    await vi.waitFor(() => expect(here()).toBe('/start/budget'));
    expect(posts).toHaveLength(2);
  });

  it('has none where a question is not answered with one', async () => {
    await goTo('/start/ready/new');
    await vi.waitFor(() => expect(at('first-run-finish')).not.toBeNull());
  });
});

it('is not opened by its address alone', async () => {
  await running.close();
  server.onboarding = () => json({ state: 'done', onboardingCompletedAt: '2026-12-01T00:00:00Z' });
  running = await openApp({ server, path: `/start/goal/${ID}/edit` });
  expect(here()).toBe('/');
});
