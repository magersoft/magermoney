import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineManager } from '@tanstack/vue-query';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { acc, json, profile } from './fixtures/income-mount';
import { leaks } from '@magermoney/ui/test/leaks';
import { giveWidth } from './fixtures/hidden-amounts';
import { privacyDevice } from './fixtures/privacy-tab';

/** TASK-122: the steps of the first run, from the first question to Home. */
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
const { i18n } = await import('../src/app/i18n.js');
const { PROFILE_KEY } = await import('../src/modules/profile/index.js');
const { useToast } = await import('@magermoney/ui');

let server: ReturnType<typeof fakeServer>;
let running: Awaited<ReturnType<typeof openApp>>;
const here = () => running.router.currentRoute.value.path;
const heading = () => $('main h1')?.textContent?.trim();
const shows = (words: string) => vi.waitFor(() => expect(heading()).toBe(words), { timeout: 5000 });
async function begin(over: Partial<Parameters<typeof openApp>[0]> = {}) {
  running = await openApp({ server, ...over });
  await shows(ru.firstRun.currencies.title);
}
async function goTo(step: string) {
  await running.router.push(`/start/${step}`);
  await settle();
}

const ID = 'a1111111-1111-4111-8111-111111111111';
const withAccounts = (list: object[]) => (path: string) =>
  path === '/accounts' ? json(list) : undefined;

beforeEach(() => {
  server = fakeServer();
  device.session = sessionOf(A);
  onlineManager.setOnline(true);
  i18n.global.locale.value = 'ru';
});
afterEach(async () => {
  await running?.close();
  vi.unstubAllGlobals();
  useToast().toast.dismiss();
  onlineManager.setOnline(true);
  i18n.global.locale.value = 'ru';
});

describe('the way through', () => {
  it('asks one question a screen, says how far it is, and skips each', async () => {
    await begin();
    expect(at('first-run-progress')?.textContent?.trim()).toBe('Шаг 1 из 5');
    expect(at('page-title')?.textContent?.trim()).toBe(ru.firstRun.title);
    await press('step-next');
    for (const [i, step] of (['accounts', 'income', 'goal', 'budget'] as const).entries()) {
      expect(here()).toBe(`/start/${step}`);
      await shows(ru.firstRun[step].title);
      expect(at('first-run-progress')?.textContent?.trim()).toBe(`Шаг ${i + 2} из 5`);
      expect(at('step-add')?.getAttribute('href')).toBe(`/start/${step}/new`);
      expect(document.querySelectorAll('main h1')).toHaveLength(1);
      await press('step-without');
    }
    expect(here()).toBe('/start/ready');
    expect(heading()).toBe(ru.firstRun.ready.titleEmpty);
    // Nothing is left to skip on the last one.
    expect(at('first-run-skip')).toBeNull();
    expect(server.actions()).toEqual(['check']);

    await press('first-run-finish');
    expect(server.actions()).toEqual(['check', 'finish']);
    expect(here()).toBe('/');
    expect(
      running.queryClient.getQueryData<typeof profile>(PROFILE_KEY)?.onboardingCompletedAt,
    ).toBeTruthy();
  });

  it('goes back one question at a time, and home from the first', async () => {
    await begin();
    await press('step-next');
    await press('step-without');
    expect(here()).toBe('/start/income');
    running.router.back();
    await settle();
    expect(here()).toBe('/start/accounts');
    running.router.back();
    await settle();
    expect(here()).toBe('/start/currencies');
    running.router.back();
    await settle();
    expect(here()).toBe('/');
    expect(server.actions()).toEqual(['check']);
  });

  it('takes a double tap for one step, however many taps are in it', async () => {
    await begin();
    await tap('step-next');
    await tap('step-without');
    await tap('step-without');
    expect(here()).toBe('/start/accounts');
    // Aimed at on purpose, a little later, it counts.
    await aWhile();
    await tap('step-without');
    expect(here()).toBe('/start/income');
  });

  it('has no «+» beside the questions, and keeps the way to the sections', async () => {
    await begin();
    for (const path of ['/start/currencies', '/start/goal', '/start/goal/new', '/start/ready']) {
      await running.router.push(path);
      await settle();
      expect(at('quick-add'), path).toBeNull();
      expect(document.querySelectorAll('[data-testid^="tab-"]'), path).toHaveLength(4);
    }
    await running.router.push('/accounts');
    await settle();
    expect(at('quick-add')).not.toBeNull();
  });

  it('gives an unknown step no screen, and the person their Home', async () => {
    await begin();
    await goTo('nowhere');
    expect(here()).toBe('/');
  });
});

describe('what is saved already', () => {
  it('is listed with the way to change it, and the main button then goes on', async () => {
    server.routes = withAccounts([
      acc(ID, 'USD', { name: 'Карта', balance: '1500' }),
      acc('a2222222-2222-4222-8222-222222222222', 'EUR', { name: 'Пустой', balance: null }),
      acc('a3333333-3333-4333-8333-333333333333', 'EUR', {
        name: 'Старый',
        archivedAt: '2026-01-01T00:00:00.000Z',
      }),
    ]);
    await begin();
    await goTo('accounts');
    const list = at('first-run-accounts-list')!;
    expect(list.textContent).toContain('Карта');
    expect(list.textContent).toMatch(/1\s500/);
    expect(list.textContent).not.toContain('Старый');
    // Nobody wrote a balance down, and that is not a zero.
    expect(at('entry-a2222222-2222-4222-8222-222222222222')!.textContent).not.toMatch(/0/);
    expect(at(`entry-${ID}`)?.getAttribute('href')).toBe(`/start/accounts/${ID}/edit`);
    expect(at('step-add')?.textContent?.trim()).toBe(ru.firstRun.accounts.more);
    expect(at('step-without')).toBeNull();

    await press('step-next');
    expect(here()).toBe('/start/income');
    await goTo('ready');
    expect(heading()).toBe(ru.firstRun.ready.title);
    expect(at('first-run-summary')!.textContent).toMatch(/Карта, Пустой/);
    expect(at('first-run-summary')!.textContent).not.toContain('Старый');
  });

  it('says of income what is left of it, and of a budget its limit', async () => {
    const source = {
      id: ID,
      name: 'Работа',
      grossAmount: '1000',
      currency: 'EUR',
      taxRate: '0.2',
      commissionRate: '0',
      netMonthly: '800.00',
      defaultAccountId: null,
      isPrimary: false,
      payDays: [],
      activeFrom: '2020-01-01',
      activeTo: null,
    };
    const budget = {
      id: ID,
      name: 'Продукты',
      icon: null,
      monthlyLimit: '450',
      currency: 'EUR',
      activeFrom: '2020-01-01',
      activeTo: null,
    };
    server.routes = (path) =>
      path === '/income-sources'
        ? json([source])
        : path === '/budgets'
          ? json([budget])
          : undefined;
    await begin();
    await goTo('income');
    expect(at(`entry-${ID}`)!.textContent).toMatch(/Работа.*800/);
    expect(at(`entry-${ID}`)!.textContent).not.toMatch(/1\s?000/);
    await goTo('budget');
    expect(at(`entry-${ID}`)!.textContent).toMatch(/Продукты.*450/);
  });

  it('leaves out a goal that is put away', async () => {
    const goal = (id: string, name: string, archivedAt: string | null) => ({
      id,
      name,
      icon: null,
      color: null,
      currency: 'EUR',
      targetAmount: '6000',
      targetDate: null,
      achievedAt: null,
      archivedAt,
      sortOrder: 0,
    });
    server.routes = (path) =>
      path === '/goals'
        ? json([
            goal(ID, 'Отпуск', null),
            goal('a2222222-2222-4222-8222-222222222222', 'Старая', '2026-01-01T00:00:00.000Z'),
          ])
        : undefined;
    await begin();
    for (const [step, list] of [
      ['goal', 'first-run-goal-list'],
      ['ready', 'first-run-summary'],
    ] as const) {
      await goTo(step);
      expect(at(list)!.textContent).toContain('Отпуск');
      expect(at(list)!.textContent).not.toContain('Старая');
    }
  });

  it('is drawn as the first column, with the amount beside it, as soon as there is money', async () => {
    giveWidth();
    server.routes = withAccounts([acc(ID, 'USD', { name: 'Карта', balance: '731955' })]);
    await begin();
    for (const step of ['accounts', 'ready']) {
      await goTo(step);
      const picture = at('first-run-picture')!;
      expect(picture.textContent).toContain(ru.firstRun.picture.says);
      // 731 955 USD at 1.16 a euro.
      expect(leaks(picture, ['630995'])).not.toEqual([]);
      expect(picture.querySelectorAll('svg').length).toBeGreaterThan(0);
      expect(document.querySelectorAll('[data-testid="first-run-picture"]')).toHaveLength(1);
    }
  });

  it('is never an amount in the page while amounts are hidden', async () => {
    const store = privacyDevice();
    store.rows.set(A, {
      version: 1,
      owner: A,
      hidden: true,
      hideGeneration: 1,
      revision: 0,
      binding: null,
    });
    server.routes = withAccounts([acc(ID, 'USD', { name: 'Карта', balance: '731955' })]);
    giveWidth();
    await begin({ store });
    for (const step of ['accounts', 'goal', 'ready']) {
      await goTo(step);
      expect(document.body.textContent).toContain('Карта');
      expect(leaks(document, ['731955', '630995'])).toEqual([]);
    }
  });

  it('says that a list did not come instead of asking as if there were nothing', async () => {
    server.routes = (path) =>
      path === '/accounts' ? new Response('{}', { status: 500 }) : undefined;
    await begin();
    await goTo('accounts');
    expect(document.body.textContent).toContain(ru.firstRun.accounts.failed);
    // The way on stays open all the same.
    await press('step-without');
    expect(here()).toBe('/start/income');
  });

  it('shows a goal which accounts are free, and the way back to add one', async () => {
    await begin();
    await goTo('goal');
    expect(at('goal-no-accounts')?.querySelector('a')?.getAttribute('href')).toBe(
      '/start/accounts',
    );
    await running.close();

    server.routes = withAccounts([
      acc(ID, 'USD', { name: 'Карта' }),
      acc('a2222222-2222-4222-8222-222222222222', 'EUR', { name: 'Занятый', goalId: ID }),
    ]);
    await begin();
    await goTo('goal');
    expect(at('goal-funding')?.textContent?.trim()).toBe('Свободные счета: Карта');
  });
});

describe('the language', () => {
  it('can be changed on every step, at once and in the profile', async () => {
    const sent: unknown[] = [];
    server.routes = (path, init) => {
      if (path !== '/me' || init?.method !== 'PATCH') return undefined;
      sent.push(JSON.parse(String(init.body)));
      Object.assign(server.me, sent.at(-1));
      return json(server.me);
    };
    await begin();
    await press('segment-en');
    expect(heading()).toBe(en.firstRun.currencies.title);
    expect(sent).toEqual([{ locale: 'en' }]);
    await press('step-next');
    expect(at('language-switch')).not.toBeNull();
    expect(heading()).toBe(en.firstRun.accounts.title);
  });
});

describe('the words', () => {
  it.each([
    ['ru', ru],
    ['en', en],
  ])('name on the last step the sections where the rest is added (%s)', (_, words) => {
    for (const text of [words.firstRun.ready.hint, words.firstRun.ready.hintEmpty]) {
      for (const section of [words.nav.accounts, words.nav.plan, words.nav.goals])
        expect(text).toContain(section);
      // It writes down what happened: a transfer, an expense, an inflow.
      expect(text).not.toContain('+');
    }
  });

  it('call the way out of all of it an end, the same to the eye and to the ear', async () => {
    await begin();
    for (const [locale, word] of [
      ['ru', 'Закончить'],
      ['en', 'Finish'],
    ] as const) {
      i18n.global.locale.value = locale;
      await settle();
      expect(at('first-run-skip')!.textContent!.trim()).toBe(word);
      expect(at('first-run-skip')!.getAttribute('aria-label')).toMatch(new RegExp(`^${word} \\S`));
    }
  });
});

describe('skipping all of it', () => {
  it('is written down, goes home and says where to find it again', async () => {
    await begin();
    await press('step-next');
    await press('first-run-skip');
    expect(server.actions()).toEqual(['check', 'finish']);
    expect(here()).toBe('/');
    expect(document.body.textContent).toContain(ru.firstRun.again);
  });

  it('sends one end for two presses', async () => {
    await begin();
    let give!: (r: Response) => void;
    server.onboarding = () => new Promise((resolve) => (give = resolve));
    at('first-run-skip')!.click();
    at('first-run-skip')!.click();
    await settle();
    expect(server.actions()).toEqual(['check', 'finish']);
    expect(here()).toBe('/start/currencies');
    give(done());
    await settle();
    expect(here()).toBe('/');
  });

  it('does not claim an end the server did not confirm: it offers to repeat or to go home', async () => {
    await begin();
    server.onboarding = () => Promise.reject(new TypeError('Failed to fetch'));
    await press('first-run-skip');
    expect(here()).toBe('/start/currencies');
    expect(at('first-run-unconfirmed')?.getAttribute('role')).toBe('alert');
    expect(document.body.textContent).not.toContain(ru.firstRun.again);

    server.onboarding = () => done();
    await press('first-run-retry');
    expect(here()).toBe('/');
    expect(server.actions()).toEqual(['check', 'finish', 'finish']);
  });

  it('stops saying so once the person goes on instead', async () => {
    await begin();
    await goTo('accounts');
    server.onboarding = () => Promise.reject(new TypeError('Failed to fetch'));
    for (const on of ['step-add', 'step-without']) {
      await press('first-run-skip');
      expect(at('first-run-unconfirmed')).not.toBeNull();
      await press(on);
      expect(at('first-run-unconfirmed'), on).toBeNull();
      if (on === 'step-add') running.router.back();
      await settle();
      expect(at('first-run-unconfirmed'), on).toBeNull();
    }
    expect(here()).toBe('/start/income');
  });

  it.each([
    ['done', () => done()],
    ['no answer', () => new Response('{}', { status: 500 })],
  ])('takes no late word once the person has gone on (%s)', async (_, answer) => {
    await begin();
    let give!: (r: Response) => void;
    server.onboarding = () => new Promise((resolve) => (give = resolve));
    at('first-run-skip')!.click();
    await settle();
    await press('step-next');
    // The next screen is not waiting for anything.
    expect(at('first-run-skip')!.getAttribute('aria-busy')).toBeNull();
    give(answer());
    await settle();
    expect(here()).toBe('/start/accounts');
    expect(at('first-run-unconfirmed')).toBeNull();
    expect(document.body.textContent).not.toContain(ru.firstRun.again);

    // Asked again, it ends as usual.
    server.onboarding = () => done();
    await press('first-run-skip');
    expect(here()).toBe('/');
  });

  it('leaves for home unconfirmed, and offers nothing again until a reload', async () => {
    await begin();
    await goTo('ready');
    onlineManager.setOnline(false);
    await settle();
    expect(at('first-run-offline')?.textContent?.trim()).toBe(ru.firstRun.offline);
    await press('first-run-finish');
    // Nothing went anywhere: there is no connection to send it over.
    expect(server.actions()).toEqual(['check']);
    await press('first-run-home');
    expect(here()).toBe('/');
    expect(
      running.queryClient.getQueryData<typeof profile>(PROFILE_KEY)?.onboardingCompletedAt,
    ).toBeNull();

    onlineManager.setOnline(true);
    await running.router.push('/accounts');
    await running.router.push('/');
    await settle();
    expect(here()).toBe('/');
    expect(server.actions()).toEqual(['check']);
  });

  it('does not pull back somebody who went home while it was being written down', async () => {
    await begin();
    let give!: (r: Response) => void;
    server.onboarding = () => new Promise((resolve) => (give = resolve));
    at('first-run-skip')!.click();
    await running.router.push('/accounts');
    give(done());
    await settle();
    expect(here()).toBe('/accounts');
    expect(
      running.queryClient.getQueryData<typeof profile>(PROFILE_KEY)?.onboardingCompletedAt,
    ).toBeTruthy();
  });
});

describe('Back after it', () => {
  const back = async () => {
    running.router.back();
    await settle();
  };
  async function through() {
    await press('step-next');
    for (let i = 0; i < 4; i++) await press('step-without');
  }

  it('leads from Home to where the person came from', async () => {
    await begin();
    await through();
    await press('first-run-finish');
    await running.router.push('/settings');
    await running.router.push('/start');
    await settle();
    await through();
    await press('first-run-finish');
    expect(here()).toBe('/');
    await back();
    expect(here()).toBe('/settings');
    await back();
    expect(here()).toBe('/');
  });

  it('leaves one Home behind an invitation, not two', async () => {
    await begin();
    await through();
    await press('first-run-finish');
    expect(here()).toBe('/');
    expect(running.router.options.history.state.position).toBe(0);
  });

  it('is the same when they left by a tab or skipped the rest', async () => {
    running = await openApp({ server, path: '/settings' });
    for (const leave of [
      () => press('tab-accounts'),
      () => press('first-run-skip'),
      () => press('tab-home'),
    ]) {
      await running.router.push('/start');
      await settle();
      await press('step-next');
      await press('step-without');
      await leave();
      expect(here()).not.toMatch(/start/);
      await back();
      expect(here()).toBe('/settings');
    }
  });
});
