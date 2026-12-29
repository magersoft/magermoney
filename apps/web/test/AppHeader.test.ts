import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, type PropType, type VNode } from 'vue';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createI18n } from 'vue-i18n';
import {
  createRouter,
  createMemoryHistory,
  createWebHistory,
  type Router,
  type RouterHistory,
} from 'vue-router';
import AppShell from '../src/shared/layout/AppShell.vue';
import {
  usePageAction,
  usePageTitle,
  useRecordTitle,
  type PageAction,
} from '../src/shared/layout/page-bar';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';

const page = (text: string) => ({ template: `<p>${text}</p>` });

/**
 * A screen that claims the bar's places, so the shell can be tested end to
 * end. Defined once, outside the slot function: a component built inside one
 * is a different component on every render, which unmounts and remounts the
 * screen for as long as the shell is willing to re-render.
 *
 * A `Function` prop takes its `default` as the value itself, not as a factory
 * the way an object prop does: `() => () => null` would hand the bar a
 * function where it expects an action or nothing.
 */
const Claiming = defineComponent({
  props: {
    action: { type: Function as PropType<() => PageAction | null>, default: () => null },
    title: { type: String, default: null },
  },
  setup(props) {
    usePageAction(() => props.action());
    usePageTitle(() => props.title);
    return () => h('p', 'claiming');
  },
});

const acting = (action: () => PageAction | null) => () => h(Claiming, { action });
const titling = (title: string) => () => h(Claiming, { title });

function makeRouter(history: RouterHistory = createMemoryHistory()): Router {
  return createRouter({
    history,
    routes: [
      { path: '/', component: page('home') },
      { path: '/accounts', component: page('accounts') },
      { path: '/accounts/new', component: page('new account') },
      { path: '/accounts/:id', component: page('account') },
      { path: '/transfers', component: page('transfers') },
      { path: '/plan', component: page('plan') },
      { path: '/settings', component: page('settings') },
      { path: '/settings/rates', component: page('rates') },
    ],
  });
}

async function mountShell(
  at = '/',
  slots: Record<string, () => VNode> = {},
  history?: RouterHistory,
) {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    fallbackLocale: 'en',
    messages: { ru, en },
  });
  const router = makeRouter(history);
  await router.push(at);
  await router.isReady();
  const shell = mount(AppShell, { global: { plugins: [i18n, router] }, slots });
  await flushPromises();
  return { shell, router };
}

const back = (shell: Pick<VueWrapper, 'find'>) => shell.find('[data-testid="nav-back"]');

describe('the top bar', () => {
  it("shows no way back on a tab's own screen", async () => {
    for (const root of ['/', '/accounts', '/plan']) {
      const { shell } = await mountShell(root);
      expect(back(shell).exists(), root).toBe(false);
    }
  });

  it('shows a way back on every screen reached from another one', async () => {
    for (const inner of ['/accounts/new', '/accounts/abc', '/transfers', '/settings/rates']) {
      const { shell } = await mountShell(inner);
      expect(back(shell).exists(), inner).toBe(true);
    }
  });

  /*
   * Settings is a section of the wide window's bar and not one of the phone's
   * pill: there it is reached from the face in the corner, so it owes the way
   * back every other pushed screen has. The wide window keeps its links and
   * gains nothing beside them.
   */
  it('shows a way back from settings on a phone, and leaves the wide window as it was', async () => {
    const lead = () => h('i', { 'data-testid': 'lead' });
    const { shell } = await mountShell('/settings', { lead, default: titling('Settings') });
    expect(back(shell).text()).toBe(en.action.back);
    expect(back(shell).classes()).toContain('md:hidden');
    expect(shell.find('[data-testid="lead"]').exists()).toBe(false);

    const inner = await mountShell('/settings/rates');
    expect(back(inner.shell).classes()).not.toContain('md:hidden');
  });

  /**
   * The browser's own history: the one kept in memory never says what lies
   * behind a screen, so with it every "back" takes the way for a cold start.
   * An address typed in, or a link from outside, leaves nothing behind.
   */
  async function opened(at: string) {
    window.history.replaceState(null, '', at);
    const mounted = await mountShell(at, {}, createWebHistory());
    const landsOn = (path: string) =>
      vi.waitFor(() => expect(mounted.router.currentRoute.value.path).toBe(path));
    const goBack = () => mounted.shell.get('[data-testid="nav-back"]').trigger('click');
    return { ...mounted, landsOn, goBack };
  }

  /* Happy DOM has a history and does not walk it: `e2e/top-bar.spec.ts` takes the step for real. */
  it('steps back from settings when they were opened from another screen', async () => {
    const { router, goBack } = await opened('/plan');
    await router.push('/settings');
    await flushPromises();
    const stepped = vi.spyOn(router, 'back');
    await goBack();
    expect(stepped).toHaveBeenCalledOnce();
    expect(router.currentRoute.value.path).toBe('/settings');
  });

  it('leads home from settings opened cold', async () => {
    const { goBack, landsOn } = await opened('/settings');
    await goBack();
    await landsOn('/');
  });

  /*
   * The step out of a cold screen takes that screen's place in the history. Had
   * it been added on top, "Back" on the next screen would lead down again, and
   * rates and settings would send the person to each other for ever.
   */
  it('climbs from a cold screen under settings to settings, and from there home', async () => {
    const { goBack, landsOn } = await opened('/settings/rates');
    await goBack();
    await landsOn('/settings');
    await flushPromises();
    await goBack();
    await landsOn('/');
  });

  /* Named, not just drawn: a lone chevron is a hint, and this is the control everybody reaches for. */
  it('says "Back" rather than leaving the chevron to explain itself', async () => {
    const { shell } = await mountShell('/accounts/new');
    const button = shell.get('[data-testid="nav-back"]');
    expect(button.text()).toBe(en.action.back);
    expect(button.classes()).toContain('text-accent-foreground');
  });

  it('steps through history when there is history to step through', async () => {
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      fallbackLocale: 'en',
      messages: { ru, en },
    });
    const router = makeRouter();
    await router.push('/accounts');
    await router.push('/accounts/abc');
    await router.isReady();
    const shell = mount(AppShell, { global: { plugins: [i18n, router] } });
    await flushPromises();

    await shell.get('[data-testid="nav-back"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/accounts');
  });

  it('falls back to the owning tab when the screen was opened cold', async () => {
    const { shell, router } = await mountShell('/settings/rates');
    await shell.get('[data-testid="nav-back"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/settings');
  });

  it('leaves the corner empty when the screen offers no action', async () => {
    const { shell } = await mountShell('/accounts');
    expect(shell.find('[data-testid="page-action"]').exists()).toBe(false);
  });

  it('renders the action the screen declared, and runs it on a press', async () => {
    let ran = 0;
    const { shell } = await mountShell('/accounts/new', {
      default: acting(() => ({ label: 'Save', onSelect: () => (ran += 1) })),
    });

    const button = shell.get('[data-testid="page-action"]');
    expect(button.text()).toBe('Save');
    await button.trigger('click');
    expect(ran).toBe(1);
  });

  it('refuses the action while the screen says it is unavailable or busy, and tells one from the other', async () => {
    const pressed = vi.fn();
    const state = ref({ disabled: true, pending: false });
    const { shell } = await mountShell('/accounts/new', {
      default: acting(() => ({ label: 'Save', onSelect: pressed, ...state.value })),
    });

    const button = shell.get('[data-testid="page-action"]');
    expect(button.attributes('disabled')).toBeDefined();
    expect(button.attributes('aria-busy')).toBeUndefined();
    state.value = { disabled: true, pending: true };
    await flushPromises();
    expect(button.attributes('disabled')).toBeUndefined();
    expect(button.attributes('aria-busy')).toBe('true');
    (button.element as HTMLElement).click();
    expect(pressed).not.toHaveBeenCalled();
  });

  /*
   * The left corner is the way back's whenever there is one, and the lead's
   * only when there is not — two things there and neither is the obvious one.
   */
  it('gives the left corner to the lead only where there is no way back', async () => {
    const lead = () => h('i', { 'data-testid': 'lead' });

    const root = await mountShell('/accounts', { lead });
    expect(root.shell.find('[data-testid="lead"]').exists()).toBe(true);

    const inner = await mountShell('/accounts/new', { lead });
    expect(inner.shell.find('[data-testid="nav-back"]').exists()).toBe(true);
    expect(inner.shell.find('[data-testid="lead"]').exists()).toBe(false);
  });

  /* A bar holding nothing but a face is still a bar holding nothing. */
  it('stays undrawn on a phone even when a lead is offered', async () => {
    const { shell } = await mountShell('/', { lead: () => h('i', { 'data-testid': 'lead' }) });
    expect(shell.get('header').classes()).toContain('hidden');
  });

  /*
   * Home has no way back, no action of its own, and carries its own currency
   * switch — so on a phone there is nothing for the bar to hold. A wide window
   * keeps it: the tab links live in it there.
   */
  it('is not drawn on a phone when it would hold nothing', async () => {
    const { shell } = await mountShell('/');
    expect(shell.get('header').classes()).toContain('hidden');
    expect(shell.get('header').classes()).toContain('md:block');
  });

  it('is drawn once the screen hands it something to hold', async () => {
    const withAction = await mountShell('/', {
      default: acting(() => ({ label: 'Add', onSelect: () => {} })),
    });
    expect(withAction.shell.get('header').classes()).not.toContain('hidden');

    /* The title alone is enough: nothing else may be in the bar to hold it open. */
    const withTitle = await mountShell('/', { default: titling('Home') });
    expect(withTitle.shell.find('[data-testid="page-action"]').exists()).toBe(false);
    expect(withTitle.shell.get('header').classes()).not.toContain('hidden');

    const inner = await mountShell('/accounts/new');
    expect(inner.shell.get('header').classes()).not.toContain('hidden');
  });

  /*
   * The name of the screen, where a pushed screen puts it on iOS. A wide
   * window's bar carries the tab links instead, so the title is `md:hidden`
   * there and the screen's own heading takes over.
   */
  it('shows the screen its name, and only at phone width', async () => {
    const { shell } = await mountShell('/accounts/abc', { default: titling('Alfa Bank') });

    const heading = shell.get('[data-testid="page-title"]');
    expect(heading.text()).toBe('Alfa Bank');
    expect(heading.classes()).toContain('md:hidden');
  });

  it('says nothing where the screen carries its own large title', async () => {
    const { shell } = await mountShell('/accounts');
    expect(shell.find('[data-testid="page-title"]').exists()).toBe(false);
  });

  it('no longer carries the currency switch, which belongs to Home and to settings', async () => {
    const { shell } = await mountShell('/accounts');
    expect(shell.find('[data-testid="currency-switch"]').exists()).toBe(false);
  });

  /*
   * Where the bar is narrow for its text the word gives way to the glyph the
   * screen declared, and the stylesheet decides which of the two is seen. So
   * the button carries both, and a name that does not depend on either.
   */
  it('keeps one named button, whichever of the word and the glyph is drawn', async () => {
    const Glyph = { template: '<svg />' };
    let ran = 0;
    const { shell } = await mountShell('/accounts/abc', {
      default: acting(() => ({ label: 'Edit', icon: Glyph, onSelect: () => (ran += 1) })),
    });

    const buttons = shell.findAll('header button').filter((b) => b.text() !== en.action.back);
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.attributes('aria-label')).toBe('Edit');
    expect(buttons[0]!.text()).toBe('Edit');
    expect(buttons[0]!.get('[data-testid="page-action-icon"]').attributes('aria-hidden')).toBe(
      'true',
    );
    await buttons[0]!.trigger('click');
    expect(ran).toBe(1);
  });

  it('never cuts the name of the screen', async () => {
    const { shell } = await mountShell('/accounts/abc', { default: titling('A long name') });
    const classes = shell.get('[data-testid="page-title"]').classes().join(' ');
    expect(classes).not.toMatch(/truncate|line-clamp|text-ellipsis|overflow-hidden/);
  });

  /*
   * A bar that follows the page costs its height on every line of it. Where the
   * text is large the name leaves the buttons for a line under the bar, and that
   * line goes away with the page. Which of the two is seen is the stylesheet's
   * answer (`e2e/top-bar.spec.ts`).
   */
  it('keeps the line under the buttons out of what stays on the screen', async () => {
    const { shell } = await mountShell('/accounts/abc', { default: titling('A long name') });
    const under = shell.get('[data-testid="page-title-under"]');
    expect(under.text()).toBe('A long name');
    expect(under.element.closest('header')).toBeNull();
    expect(under.element.closest('.sticky')).toBeNull();
    expect(under.element.closest('main')).toBeNull();
  });

  /* The bar's height is one for every record, so nothing under it moves when the name arrives. */
  it('holds the place of a name with a word, and leaves a long name to the screen', async () => {
    const Record = defineComponent({
      props: { name: { type: String, default: null } },
      setup(props) {
        useRecordTitle(
          () => props.name,
          () => 'Account',
        );
        return () => h('p', 'record');
      },
    });
    const title = async (name?: string) => {
      const { shell } = await mountShell('/accounts/abc', { default: () => h(Record, { name }) });
      return shell.get('[data-testid="page-title"]').text();
    };
    expect(await title()).toBe('Account');
    expect(await title('Everyday')).toBe('Everyday');
    expect(await title('Everyday account in euros')).toBe('Account');
  });

  /* A screen that declares no glyph keeps its word at every width. */
  it('writes the action out rather than drawing it as a glyph', async () => {
    const { shell } = await mountShell('/plan', {
      default: acting(() => ({ label: 'Add', ariaLabel: 'Add income source', onSelect: () => {} })),
    });

    const button = shell.get('[data-testid="page-action"]');
    expect(button.text()).toBe('Add');
    expect(button.attributes('aria-label')).toBe('Add income source');
    expect(button.find('svg').exists()).toBe(false);
  });

  it('no longer carries the theme, which belongs to the settings screen', async () => {
    const { shell } = await mountShell('/settings');
    expect(shell.find('header').text()).not.toContain('Theme');
    expect(shell.findAll('header button').map((b) => b.text())).toEqual([en.action.back]);
  });

  /*
   * A form is sent from the bar (TASK-194). The button belongs to the form by its id, so
   * Enter in a field presses it too, and the form hears one `submit` either way.
   */
  describe('with the action of a form', () => {
    const Form = defineComponent({
      props: {
        pending: Boolean,
        disabled: Boolean,
        sent: { type: Function as PropType<() => void>, default: () => {} },
      },
      setup(props) {
        usePageTitle(() => 'New goal');
        usePageAction(() => ({
          label: 'Create',
          ariaLabel: 'Create goal',
          form: 'goal',
          pending: props.pending,
          pendingLabel: 'Creating…',
          disabled: props.disabled,
          describedBy: 'why',
        }));
        return () =>
          h('form', { id: 'goal', onSubmit: (e: Event) => (e.preventDefault(), props.sent()) });
      },
    });
    const opened = async (props = {}) => {
      const sent = vi.fn();
      const { shell, router } = await mountShell('/accounts/new', {
        default: () => h(Form, { sent, ...props }),
      });
      return { shell, router, sent, button: shell.get('[data-testid="page-action"]') };
    };

    it('is the button of that form and says why it cannot be pressed', async () => {
      const { button } = await opened({ disabled: true });
      expect(button.attributes()).toMatchObject({
        type: 'submit',
        form: 'goal',
        'aria-label': 'Create goal',
        'aria-describedby': 'why',
      });
      expect(button.text()).toBe('Create');
    });

    it('says what it is doing over its word, which keeps the width, while the save is on its way', async () => {
      const { button } = await opened({ pending: true });
      await vi.waitFor(() =>
        expect(button.get('[data-testid="page-action-pending"]').text()).toBe('Creating…'),
      );
      expect(button.get('[data-slot="page-action-word"]').text()).toBe('Create');
      expect(button.attributes('aria-label')).toBe('Create goal');
      expect(button.attributes('disabled')).toBeUndefined();
      expect(button.attributes('aria-disabled')).toBe('true');
    });

    /* The held button hears nothing: a tap on it is a tap on the bar. */
    it('takes a tap for the next screen’s action only when the taps have stopped', async () => {
      vi.useFakeTimers({ toFake: ['performance'] });
      try {
        const next = vi.fn();
        const { shell, router } = await mountShell('/accounts/new', {
          default: acting(() => ({ label: 'Finish', ariaLabel: 'Finish', onSelect: next })),
        });
        const tap = (selector: string) =>
          shell
            .get(selector)
            .element.dispatchEvent(
              new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }),
            );
        tap('header > div');
        await router.push('/accounts');
        for (let i = 0; i < 3; i++) {
          vi.advanceTimersByTime(200);
          tap('[data-testid="page-action"]');
        }
        expect(next).not.toHaveBeenCalled();
        vi.advanceTimersByTime(400);
        tap('[data-testid="page-action"]');
        expect(next).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    /* On a small phone the name of the screen goes under the bar and the word stays a word. */
    it('lets the title give way before the word', async () => {
      const { shell } = await opened();
      expect(shell.get('[data-testid="page-title"]').classes().join(' ')).toContain(
        '@max-[22rem]/bar:hidden',
      );
      expect(shell.get('[data-testid="page-title-under"]').classes().join(' ')).toContain(
        '@max-[22rem]/bar:block',
      );
      expect(shell.find('[data-testid="page-action-icon"]').exists()).toBe(false);
    });
  });

  /*
   * «Edit» opens a form whose «Save» stands where «Edit» was, and saving leads back to
   * «Edit». The second tap of two was meant for neither of them.
   */
  it('lets go of the second tap of two when the screen has changed under it', async () => {
    const ran = vi.fn();
    const { shell, router } = await mountShell('/accounts/abc', {
      default: acting(() => ({ label: 'Edit', onSelect: ran })),
    });
    const tap = () => shell.get('[data-testid="page-action"]').trigger('click', { detail: 1 });
    await tap();
    await router.push('/accounts/new');
    await tap();
    expect(ran).toHaveBeenCalledTimes(1);
    /* A key goes with what it is on. */
    await shell.get('[data-testid="page-action"]').trigger('click', { detail: 0 });
    expect(ran).toHaveBeenCalledTimes(2);
  });

  it('takes two taps in a row on one screen', async () => {
    const ran = vi.fn();
    const { shell } = await mountShell('/accounts/abc', {
      default: acting(() => ({ label: 'Edit', onSelect: ran })),
    });
    for (let i = 0; i < 2; i += 1)
      await shell.get('[data-testid="page-action"]').trigger('click', { detail: 1 });
    expect(ran).toHaveBeenCalledTimes(2);
  });
});
