import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createPinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  revealFirst,
} from '@magermoney/ui';
import { leaks } from '@magermoney/ui/test/leaks';
import App from '../src/app/App.vue';
import { SHOWN_ACCOUNT_KEY } from '../src/app/follow-session';
import { ruPlural } from '../src/app/i18n';
import RecordBalanceSheet from '../src/modules/accounts/ui/RecordBalanceSheet.vue';
import DashboardPage from '../src/modules/dashboard/ui/DashboardPage.vue';
import { SettingsPage } from '../src/modules/profile';
import { resetDisplayCurrency } from '../src/modules/rates';
import { API_KEY, OWNER_KEY } from '../src/shared/api/use-api';
import { usePageTitle } from '../src/shared/layout/page-bar';
import { PRIVACY_KEY } from '../src/shared/privacy';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { privacyDevice } from './fixtures/privacy-tab';

/**
 * TASK-116: the whole signed-in app, with the real privacy state behind it and
 * amounts long enough to be recognised wherever they turn up.
 */
const OWNER = '99999999-9999-4999-8999-999999999999';
const BALANCE = '7654321.09';
// Not 3456789 or 2345678: the days of the calendar in a row read like that.
const GROSS = '3958671.12';
const RENT = '2849517.9';
const amounts = [BALANCE, GROSS, RENT];

const account = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Card',
  bank: 'Bank',
  country: 'PT',
  currency: 'USD',
  kind: 'cash',
  cardType: null,
  isSpending: true,
  isPinned: true,
  cardLast4: null,
  cardNetwork: null,
  cardTier: null,
  cardExpires: null,
  colorway: null,
  note: null,
  sortOrder: 0,
  archivedAt: null,
  goalId: null,
  balance: BALANCE,
  balanceRecordedAt: null,
};
const answers: Record<string, unknown> = {
  '/accounts': [account],
  '/me/currencies': [
    {
      code: 'USD',
      kind: 'fiat',
      scale: 2,
      symbol: null,
      nameRu: null,
      nameEn: null,
      icon: null,
      rateSource: 'open-er-api',
    },
  ],
  '/income-sources': [
    {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Job',
      grossAmount: GROSS,
      currency: 'USD',
      taxRate: '0',
      commissionRate: '0',
      payDays: [10, 25],
      isPrimary: true,
      activeFrom: '2026-01-01',
      activeTo: null,
      defaultAccountId: null,
      netMonthly: GROSS,
    },
  ],
  '/expenses': [
    {
      id: '44444444-4444-4444-8444-444444444444',
      categoryId: '55555555-5555-4555-8555-555555555555',
      name: 'Rent',
      amount: RENT,
      currency: 'USD',
      period: 'monthly',
      billingDay: 5,
      billingMonth: null,
      isEssential: true,
      activeFrom: '2026-01-01',
      activeTo: null,
    },
  ],
};

const AccountScreen = {
  components: { RecordBalanceSheet },
  setup() {
    usePageTitle(() => account.name);
    const open = ref(true);
    return { open, id: account.id };
  },
  template: '<RecordBalanceSheet :account-id="id" :open="open" @update:open="open = $event" />',
};

/** A screen that asks before it deletes, as every one of them does. */
const Deletes = {
  components: {
    AlertDialog,
    AlertDialogAction,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogTitle,
  },
  setup() {
    const asks = ref(false);
    const listed = ref(true);
    return { asks, listed, confirm: () => void revealFirst() };
  },
  template: `<main>
    <h1>Deletes</h1>
    <button v-if="listed" data-testid="delete" @click="asks = true">Delete</button>
    <AlertDialog v-model:open="asks">
      <AlertDialogContent>
        <AlertDialogTitle>Delete?</AlertDialogTitle>
        <AlertDialogDescription>For good.</AlertDialogDescription>
        <AlertDialogAction data-testid="delete-confirm" @click="confirm">Yes</AlertDialogAction>
        <button data-testid="unlist" @click="listed = false">Gone</button>
      </AlertDialogContent>
    </AlertDialog>
  </main>`,
};

let w: VueWrapper | undefined;
let writes: string[];
let answerWrite: () => Promise<Response>;

type Locale = 'ru' | 'en';
type Tab = Awaited<ReturnType<ReturnType<typeof privacyDevice>['tab']>>;

async function open(privacy: Tab, { at = '/', locale = 'ru' as Locale } = {}) {
  resetDisplayCurrency();
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (path: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') {
      writes.push(path);
      return answerWrite();
    }
    if (path === '/me')
      return json({
        id: OWNER,
        displayName: 'Anna',
        locale,
        defaultCurrency: 'USD',
        reportingCurrencies: ['USD'],
        onboardingCompletedAt: null,
        avatarEmoji: null,
        avatarColor: null,
      });
    return json(answers[path.split('?')[0]!] ?? []);
  };
  const blank = { template: '<div />' };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: DashboardPage, meta: { title: 'dashboard.title' } },
      {
        path: '/settings',
        name: 'settings',
        component: SettingsPage,
        meta: { title: 'settings.title' },
      },
      {
        path: '/accounts/:id',
        name: 'account',
        component: AccountScreen,
        meta: { title: 'accounts.detailTitle' },
      },
      ...['accounts', 'plan', 'savings', 'rates', 'close-month', 'income-source'].map((name) => ({
        path: `/${name}`,
        name,
        component: blank,
      })),
      { path: '/deletes', component: Deletes },
      { path: '/:rest(.*)*', component: blank },
    ],
  });
  await router.push(at);
  w = mount(App, {
    attachTo: document.body,
    global: {
      plugins: [
        createPinia(),
        [
          VueQueryPlugin,
          {
            queryClient: new QueryClient({
              defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
            }),
          },
        ],
        createI18n({
          legacy: false,
          locale,
          fallbackLocale: 'en',
          messages: { ru, en },
          pluralRules: { ru: ruPlural },
        }),
        router,
      ],
      provide: {
        [API_KEY as symbol]: { fetch },
        [OWNER_KEY as symbol]: () => OWNER,
        [SHOWN_ACCOUNT_KEY as symbol]: ref(OWNER),
        [PRIVACY_KEY as symbol]: privacy,
      },
    },
  });
  await settle();
  return router;
}

/** A screen is ready after a chain of requests, each one a timer away. */
async function settle() {
  for (let i = 0; i < 10; i++) {
    await flushPromises();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

const get = (selector: string) => {
  const found = document.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`No ${selector}`);
  return found;
};
const button = (name: string) => {
  const found = [...document.querySelectorAll('button')].find(
    (b) => b.textContent!.trim() === name,
  );
  if (!found) throw new Error(`No button ${name}`);
  return found;
};
const eye = () => get('[data-testid="home-hide-amounts"]');
const setting = () => get('[data-testid="settings-hide-amounts"]');

beforeEach(() => {
  writes = [];
  answerWrite = async () => new Response('{}', { status: 500 });
});
afterEach(() => {
  w?.unmount();
  w = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe.each(['ru', 'en'] as const)('hiding amounts in the app shell (%s)', (locale) => {
  const words = { ru, en }[locale].privacy;

  it('starts a cold tab with nothing to read, then shows what the person left shown', async () => {
    const privacy = await privacyDevice().tab(OWNER, { read: false });
    await open(privacy, { locale });
    // Not known yet whether there is a PIN: nothing of the account is on the page.
    expect(document.querySelector('[data-testid="capital-total"]')).toBeNull();
    expect(leaks(document, amounts)).toEqual([]);
    await privacy.signIn();
    await settle();
    expect(leaks(document, [BALANCE])).not.toEqual([]);
  });

  it('is one setting on Home and in Settings, apart from the bar’s action', async () => {
    const privacy = await privacyDevice().tab(OWNER);
    const router = await open(privacy, { locale });
    expect(eye().getAttribute('aria-label')).toBe(words.hide);
    expect(eye().getAttribute('aria-pressed')).toBe('false');
    expect(eye().tagName).toBe('BUTTON');
    expect(document.querySelector('header')!.contains(eye())).toBe(false);

    eye().click();
    await flushPromises();
    expect(eye().getAttribute('aria-pressed')).toBe('true');
    expect(leaks(document, amounts)).toEqual([]);
    expect(document.body.textContent).toContain(words.hiddenAmount);
    expect(get('[data-testid="capital-total"]').textContent).toContain('$');

    await router.push('/settings');
    await settle();
    expect(setting().getAttribute('aria-checked')).toBe('true');
    const label = document.getElementById(setting().getAttribute('aria-labelledby')!);
    expect(label!.textContent!.trim()).toBe(words.setting);

    setting().click();
    await flushPromises();
    expect(privacy.masked.value).toBe(false);
    await router.push('/');
    await settle();
    expect(eye().getAttribute('aria-pressed')).toBe('false');
    expect(leaks(document, [BALANCE])).not.toEqual([]);
  });

  /* The switch lies in a row that takes the tap too: one tap is one change, wherever it lands. */
  it('changes once for a tap on the switch and once for a tap on its row', async () => {
    const privacy = await privacyDevice().tab(OWNER);
    await open(privacy, { at: '/settings', locale });
    const save = vi.spyOn(privacy, 'saveMask');
    setting().click();
    await settle();
    expect(save.mock.calls).toEqual([[true]]);
    document.getElementById(setting().getAttribute('aria-labelledby')!)!.click();
    await settle();
    expect(save.mock.calls).toEqual([[true], [false]]);
    expect(setting().getAttribute('aria-checked')).toBe('false');
  });

  it('gives the tab the route’s own name while amounts are hidden', async () => {
    const privacy = await privacyDevice().tab(OWNER);
    await open(privacy, { at: `/accounts/${account.id}`, locale });
    expect(document.title).toContain('Card');
    await privacy.saveMask(true);
    await nextTick();
    expect(document.title).not.toContain('Card');
    expect(document.title).toContain({ ru, en }[locale].accounts.detailTitle);
    // A background tab is still found by its name when nothing is hidden.
    await privacy.saveMask(false);
    privacy.background();
    await nextTick();
    expect(document.title).toContain('Card');
  });
});

describe('the eye', () => {
  it('hides in the same frame while the tab is still being checked', async () => {
    const device = privacyDevice();
    const privacy = await device.tab(OWNER);
    await open(privacy);
    expect(leaks(document, [BALANCE])).not.toEqual([]);
    vi.spyOn(device.storage, 'get').mockReturnValue(new Promise(() => {}));
    void privacy.resume();
    eye().click();
    await nextTick();
    expect(leaks(document, amounts)).toEqual([]);
    await flushPromises();
    expect(device.rows.get(OWNER)).toMatchObject({ hidden: true });
  });
});

describe('a reveal in this tab', () => {
  it('leaves the setting on in Settings, which says what this tab does', async () => {
    const privacy = await privacyDevice().tab(OWNER);
    await privacy.saveMask(true);
    await open(privacy, { at: '/settings' });
    expect(setting().getAttribute('aria-checked')).toBe('true');
    expect(document.querySelector('[data-testid="settings-amounts-now"]')).toBeNull();
    privacy.revealHere();
    await nextTick();
    expect(setting().getAttribute('aria-checked')).toBe('true');
    expect(get('[data-testid="settings-amounts-now"]').textContent).toBe(ru.privacy.shownHere);
    setting().click();
    await flushPromises();
    expect(privacy.saved.value).toBe(false);
    expect(privacy.masked.value).toBe(false);
  });
});

describe('another tab', () => {
  it('hides an open sheet at once and leaves the reveal to this one', async () => {
    const device = privacyDevice();
    const [privacy, peer] = [await device.tab(OWNER), await device.tab(OWNER)];
    await open(privacy, { at: `/accounts/${account.id}` });
    expect(leaks(document, [BALANCE])).not.toEqual([]);
    void peer.saveMask(true);
    await nextTick();
    expect(leaks(document, amounts)).toEqual([]);
    await peer.saveMask(false);
    await flushPromises();
    expect(leaks(document, amounts)).toEqual([]);
  });
});

describe('a question asked over another question', () => {
  /** Hidden while «Delete?» was open: its button asks to show the amounts and goes away with it. */
  async function confirmed({ gone = false, focused = true } = {}) {
    const privacy = await privacyDevice().tab(OWNER);
    await open(privacy, { at: '/deletes' });
    /* Safari does not focus a button that was pressed. */
    if (focused) get('[data-testid="delete"]').focus();
    get('[data-testid="delete"]').click();
    await settle();
    if (gone) get('[data-testid="unlist"]').click();
    await privacy.saveMask(true);
    if (focused) get('[data-testid="delete-confirm"]').focus();
    get('[data-testid="delete-confirm"]').click();
    await settle();
    expect(document.querySelector('[data-testid="delete-confirm"]')).toBeNull();
    return privacy;
  }

  it.each([
    ['no', ru.privacy.prompt.keep, true],
    ['no, in Safari', ru.privacy.prompt.keep, false],
    ['yes', ru.privacy.prompt.show, true],
  ])('returns to the button that opened the first one (%s)', async (_, answer, focused) => {
    await confirmed({ focused });
    button(answer).click();
    await settle();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(get('[data-testid="delete"]'));
  });

  it('goes to the name of the screen when that button is gone too', async () => {
    await confirmed({ gone: true });
    button(ru.privacy.prompt.keep).click();
    await settle();
    expect(document.activeElement).toBe(get('main h1'));
  });
});

describe('a form that is being filled in', () => {
  const field = () => document.querySelector<HTMLInputElement>('[data-slot="money-input"]');
  const DRAFT = '8123456.7';

  async function typing() {
    const device = privacyDevice();
    const privacy = await device.tab(OWNER);
    await open(privacy, { at: `/accounts/${account.id}` });
    field()!.focus();
    field()!.value = '8123456,7';
    field()!.dispatchEvent(new Event('input'));
    const note = get('[data-testid="balance-note"] input') as HTMLInputElement;
    note.value = 'лишнее 8123456';
    note.dispatchEvent(new Event('input'));
    await nextTick();
    expect(leaks(document, [DRAFT])).not.toEqual([]);
    return { device, privacy };
  }

  it('leaves the page, keeps the draft in memory, and comes back only by a clear yes', async () => {
    const { device, privacy } = await typing();
    const stored = [vi.spyOn(Storage.prototype, 'setItem'), vi.spyOn(history, 'replaceState')];
    await privacy.saveMask(true);
    await flushPromises();
    expect(field()).toBeNull();
    expect(leaks(document, [...amounts, DRAFT])).toEqual([]);

    get('[data-slot="hidden-field"]').click();
    await flushPromises();
    expect(get('[role="alertdialog"]').textContent).toContain(ru.privacy.prompt.title);
    // Over the sheet that asked: both sit in the body on one layer, so the later one is on top.
    expect(
      get('[data-slot="quick-action-sheet"]').compareDocumentPosition(get('[role="alertdialog"]')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    button(ru.privacy.prompt.keep).click();
    await flushPromises();
    expect(privacy.masked.value).toBe(true);
    expect(field()).toBeNull();
    await settle();
    expect(document.activeElement).toBe(get('[data-slot="hidden-field"]'));

    get('[data-slot="hidden-field"]').click();
    await flushPromises();
    button(ru.privacy.prompt.show).click();
    await flushPromises();
    expect(field()!.value).toBe('8123456,7');
    expect(document.activeElement).toBe(field());
    // Shown in this tab only: the setting is what it was.
    expect((device.rows.get(OWNER) as { hidden: boolean }).hidden).toBe(true);

    // Hiding again takes the permission back.
    await privacy.saveMask(true);
    await flushPromises();
    expect(field()).toBeNull();
    expect(leaks(document, [...amounts, DRAFT])).toEqual([]);
    expect(JSON.stringify([...device.rows, ...stored.flatMap((s) => s.mock.calls)])).not.toContain(
      '8123456',
    );
  });

  it('does not save while hidden, and does not stop what was already sent', async () => {
    const { privacy } = await typing();
    await privacy.saveMask(true);
    await flushPromises();
    get('[data-slot="quick-action-confirm"]').click();
    await flushPromises();
    expect(writes).toEqual([]);
    button(ru.privacy.prompt.show).click();
    await flushPromises();
    // The answer showed the amounts; it did not press Save for the person.
    expect(writes).toEqual([]);

    let arrive!: (response: Response) => void;
    answerWrite = () => new Promise((resolve) => (arrive = resolve));
    get('[data-slot="quick-action-confirm"]').click();
    await flushPromises();
    expect(writes).toHaveLength(1);
    await privacy.saveMask(true);
    arrive(
      new Response(
        JSON.stringify({
          id: '33333333-3333-4333-8333-333333333333',
          accountId: account.id,
          amount: DRAFT,
          recordedAt: '2026-09-11T00:00:00.000Z',
          origin: 'manual',
          transferId: null,
          inflowId: null,
          note: null,
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      ),
    );
    await flushPromises();
    expect(writes).toHaveLength(1);
    expect(document.querySelector('[data-testid="balance-form"]')).toBeNull();
    expect(leaks(document, [...amounts, DRAFT])).toEqual([]);
  });

  it('is left alone while its tab is away when nothing was hidden', async () => {
    const { privacy } = await typing();
    const note = get('[data-testid="balance-note"] input') as HTMLInputElement;
    for (const input of [field()!, note]) {
      input.focus();
      input.setSelectionRange(2, 2);
      privacy.background();
      await flushPromises();
      expect(input.isConnected).toBe(true);
      await privacy.resume();
      await flushPromises();
      expect(document.activeElement).toBe(input);
      expect(input.selectionStart).toBe(2);
    }
  });

  it('is covered with its tab when amounts are shown only for a while, and comes back with the focus', async () => {
    const { privacy } = await typing();
    await privacy.saveMask(true);
    privacy.revealHere();
    await nextTick();
    field()!.focus();
    privacy.background();
    await flushPromises();
    expect(leaks(document, [...amounts, DRAFT])).toEqual([]);
    await privacy.resume();
    await flushPromises();
    expect(field()!.value).toBe('8123456,7');
    expect(document.activeElement).toBe(field());
  });

  it('is not disturbed when a visible window is focused again', async () => {
    const { privacy } = await typing();
    const before = field();
    const waking = privacy.resume();
    await nextTick();
    expect(field()).toBe(before);
    expect(revealFirst()).toBe(true);
    await waking;
    expect(field()).toBe(before);
  });
});

describe('a device that will not cooperate', () => {
  it('hides anyway when the choice cannot be saved, and says so', async () => {
    const device = privacyDevice();
    const privacy = await device.tab(OWNER);
    const router = await open(privacy);
    vi.spyOn(device.storage, 'update').mockRejectedValue(new Error('full'));
    eye().click();
    await flushPromises();
    expect(leaks(document, amounts)).toEqual([]);
    await vi.waitFor(() => expect(document.body.textContent).toContain(ru.privacy.hideNotSaved));
    // The line stays when the toast is gone, on both screens, and the switch claims no saved choice.
    expect(get('[data-testid="home-amounts-tab-only"]').textContent).toContain(ru.privacy.tabOnly);
    await router.push('/settings');
    await settle();
    expect(setting().getAttribute('aria-checked')).toBe('false');
    expect(get('[data-testid="settings-amounts-now"]').textContent).toBe(ru.privacy.tabOnly);
    await router.push('/');
    await settle();
    // Nothing was kept, so nothing on the device has to be undone to show them.
    eye().click();
    await flushPromises();
    expect(leaks(document, [BALANCE])).not.toEqual([]);
    expect(document.querySelector('[data-testid="home-amounts-tab-only"]')).toBeNull();
  });

  it('keeps amounts hidden when the choice to show them cannot be saved, and says so', async () => {
    const device = privacyDevice();
    const privacy = await device.tab(OWNER);
    await privacy.saveMask(true);
    await open(privacy);
    vi.spyOn(device.storage, 'update').mockRejectedValue(new Error('full'));
    eye().click();
    await flushPromises();
    expect(leaks(document, amounts)).toEqual([]);
    await vi.waitFor(() => expect(document.body.textContent).toContain(ru.privacy.showNotSaved));
  });

  it('shows nothing until the setting can be read, says why, and reads it again when asked', async () => {
    const device = privacyDevice();
    device.rows.set(OWNER, { version: 1, owner: OWNER, hidden: 'maybe' });
    const privacy = await device.tab(OWNER);
    await open(privacy);
    expect(leaks(document, amounts)).toEqual([]);
    expect(get('[role="alert"]').textContent).toContain(ru.privacyUnavailable.title);
    device.rows.delete(OWNER);
    button(ru.readState.retry).click();
    await settle();
    expect(leaks(document, [BALANCE])).not.toEqual([]);
  });
});
