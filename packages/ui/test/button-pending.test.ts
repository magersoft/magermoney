import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { announce, Button, LiveAnnouncer, PENDING_AFTER, PENDING_FOR } from '../src';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
  announce('');
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const pass = async (ms: number) => {
  vi.advanceTimersByTime(ms);
  await nextTick();
};
const shown = (w: ReturnType<typeof mount>) => w.find('[data-slot="button-pending"]').exists();

function button(props: Record<string, unknown> = {}, attrs: Record<string, unknown> = {}) {
  return mount(Button, {
    attachTo: document.body,
    props: { pendingLabel: 'Saving…', ...props },
    attrs,
    slots: { default: 'Save' },
  });
}

describe('a button that waits', () => {
  it('says so to a screen reader from the press, and is not disabled', async () => {
    const w = button();
    expect(w.attributes('aria-busy')).toBeUndefined();
    await w.setProps({ pending: true });
    expect(w.attributes('aria-busy')).toBe('true');
    expect(w.attributes('aria-disabled')).toBe('true');
    expect(w.attributes('disabled')).toBeUndefined();
    expect(w.attributes('data-pending')).toBe('');
  });

  it('keeps the focus, also where what it waits for would disable it', async () => {
    const w = button();
    w.element.focus();
    await w.setProps({ pending: true, disabled: true });
    expect(w.attributes('disabled')).toBeUndefined();
    expect(document.activeElement).toBe(w.element);
    await w.setProps({ pending: false, disabled: false });
    expect(document.activeElement).toBe(w.element);
  });

  it('lets no press through, neither to its own handler nor to its form', async () => {
    const click = vi.fn();
    const submit = vi.fn((e: Event) => e.preventDefault());
    const w = mount(
      {
        components: { Button },
        props: ['pending'],
        methods: { click, submit },
        template: `<form @submit="submit"><Button type="submit" :pending="pending" pending-label="Saving…" @click="click">Save</Button></form>`,
      },
      { attachTo: document.body, props: { pending: false } },
    );
    await w.find('button').trigger('click');
    expect(click).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
    await w.setProps({ pending: true });
    await w.find('button').trigger('click');
    w.find('button').element.click();
    expect(click).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('is still disabled for a reason of its own', () => {
    expect(button({ disabled: true }).attributes('disabled')).toBeDefined();
  });

  it('draws nothing for an answer that comes at once', async () => {
    const w = button({ pending: true });
    await pass(PENDING_AFTER - 1);
    expect(shown(w)).toBe(false);
    await w.setProps({ pending: false });
    await pass(1000);
    expect(shown(w)).toBe(false);
  });

  it('says what it is doing, beside a turning ring', async () => {
    const w = button({ pending: true });
    await pass(PENDING_AFTER);
    const wait = w.find('[data-slot="button-pending"]');
    expect(wait.text()).toBe('Saving…');
    expect(wait.find('svg').attributes('aria-hidden')).toBe('true');
    expect(wait.find('svg').classes()).toEqual(
      expect.arrayContaining(['animate-spin', 'motion-reduce:animate-none']),
    );
  });

  it('does not blink: once drawn it stays a moment, and the press is free at once', async () => {
    const click = vi.fn();
    const w = button({ pending: true }, { onClick: click });
    await pass(PENDING_AFTER + 10);
    await w.setProps({ pending: false });
    expect(shown(w)).toBe(true);
    expect(w.attributes('aria-disabled')).toBeUndefined();
    await w.trigger('click');
    expect(click).toHaveBeenCalledTimes(1);
    await pass(PENDING_FOR - 20);
    expect(shown(w)).toBe(true);
    await pass(20);
    expect(shown(w)).toBe(false);
  });

  it('goes at once when it has been in sight long enough', async () => {
    const w = button({ pending: true });
    await pass(PENDING_AFTER + PENDING_FOR);
    await w.setProps({ pending: false });
    await nextTick();
    expect(shown(w)).toBe(false);
  });

  it('leaves an icon in its place and puts the ring around it', async () => {
    const w = mount(Button, {
      props: { size: 'icon', pending: true, pendingLabel: 'Saving…' },
      slots: { default: '<svg data-testid="star" />' },
    });
    await pass(PENDING_AFTER);
    expect(w.find('[data-testid="star"]').exists()).toBe(true);
    expect(w.attributes('data-pending-look')).toBe('ring');
    expect(w.find('[data-slot="button-pending"]').text()).toBe('');
  });

  it('is heard once, and not at all when the answer is quick', async () => {
    const said = mount(LiveAnnouncer, { attachTo: document.body });
    const quick = button({ pending: true });
    await pass(PENDING_AFTER - 1);
    await quick.setProps({ pending: false });
    await pass(1000);
    expect(said.text()).toBe('');

    const slow = button({ pending: true });
    await pass(PENDING_AFTER);
    expect(said.text()).toBe('Saving…');
    expect(said.attributes('aria-live')).toBe('polite');
    /* Taken away, so that the same words are news the next time. */
    await pass(5000);
    expect(said.text()).toBe('');
    await slow.setProps({ pending: false });
  });

  /** Every time words came into the page: what a screen reader goes by. */
  function hearing() {
    mount(LiveAnnouncer, { attachTo: document.body });
    const heard: string[] = [];
    const place = document.querySelector('[data-slot="announcer"]')!;
    const observer = new MutationObserver(() => undefined);
    observer.observe(place, { subtree: true, characterData: true, childList: true });
    return () => {
      const words = place.textContent!.trim();
      if (observer.takeRecords().length && words) heard.push(words);
      return heard;
    };
  }

  it('is heard again at the second try, however soon after the first it comes', async () => {
    const heard = hearing();
    const w = button({ pending: true });
    await pass(PENDING_AFTER);
    expect(heard()).toEqual(['Saving…']);
    await w.setProps({ pending: false });
    await pass(PENDING_FOR);
    expect(heard()).toHaveLength(1);
    /* The words of the first try are still there. */
    await w.setProps({ pending: true });
    await pass(PENDING_AFTER);
    expect(heard()).toEqual(['Saving…', 'Saving…']);
    await pass(1000);
    expect(heard()).toHaveLength(2);
  });

  it('is heard once in a try, also where two parts of the screen say it', async () => {
    const heard = hearing();
    button({ pending: true });
    button({ pending: true });
    await pass(PENDING_AFTER);
    expect(heard()).toEqual(['Saving…']);
    await pass(1000);
    expect(heard()).toHaveLength(1);
  });

  it('is drawn a fifth of a second after the press, for two fifths at least', async () => {
    const w = button({ pending: true });
    await pass(199);
    expect(shown(w)).toBe(false);
    await pass(1);
    expect(shown(w)).toBe(true);
    await w.setProps({ pending: false });
    await pass(399);
    expect(shown(w)).toBe(true);
    await pass(1);
    expect(shown(w)).toBe(false);
  });
});
