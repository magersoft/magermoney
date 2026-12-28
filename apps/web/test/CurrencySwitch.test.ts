import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import type { CurrencyDto, ProfileDto } from '@magermoney/contracts';
import CurrencySwitch from '../src/modules/rates/ui/CurrencySwitch.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';

const profileWith = (reportingCurrencies: string[]): ProfileDto => ({
  id: '11111111-1111-4111-8111-111111111111',
  displayName: null,
  locale: 'en',
  defaultCurrency: 'USD',
  reportingCurrencies,
  onboardingCompletedAt: null,
  avatarEmoji: null,
  avatarColor: null,
});

const currency = (code: string): CurrencyDto => ({
  code,
  kind: 'fiat',
  scale: 2,
  symbol: null,
  nameRu: null,
  nameEn: code,
  icon: null,
  rateSource: 'open-er-api',
});

function mountSwitch(codes = ['USD', 'EUR']) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(['me'], profileWith(codes));
  queryClient.setQueryData(['currencies', 'connected'], codes.map(currency));

  const Probe = defineComponent({ setup: () => () => h(CurrencySwitch) });

  return mount(Probe, {
    global: {
      plugins: [
        [VueQueryPlugin, { queryClient }],
        createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages: { ru, en } }),
      ],
      provide: { api: { fetch: () => Promise.reject(new Error('offline')) } },
      stubs: { RouterLink: RouterLinkStub },
    },
  });
}

describe('CurrencySwitch', () => {
  // The switch is one instance for the whole app, so a mount with a different
  // set of currencies has to start from a clean one.
  beforeEach(resetDisplayCurrency);

  it('takes no room at all when there is one currency to switch between', async () => {
    const wrapper = mountSwitch(['USD']);
    await flushPromises();
    expect(wrapper.find('[data-testid="currency-switch"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('gives every segment a 44px target on a coarse pointer', async () => {
    const wrapper = mountSwitch();
    await flushPromises();

    const segments = wrapper.get('[data-testid="currency-switch"]').findAll('button');

    expect(segments).toHaveLength(2);
    for (const segment of segments) {
      /*
       * The utility rather than the design system's base-layer touch rule: a
       * `min-h-*` utility is emitted into the `utilities` layer and would win
       * against `base` on the same property, whatever `data-slot` says.
       */
      expect(segment.classes()).toContain('pointer-coarse:min-h-11');
    }
  });

  it('offers one segment per reporting currency', async () => {
    const wrapper = mountSwitch();
    await flushPromises();

    expect(wrapper.get('[data-testid="currency-switch"]').text()).toContain('USD');
    expect(wrapper.get('[data-testid="currency-switch"]').text()).toContain('EUR');
  });

  it('keeps both codes visible on a phone when there are only two of them', async () => {
    const wrapper = mountSwitch();
    await flushPromises();

    const codes = wrapper.get('[data-testid="currency-switch"]').findAll('span.font-mono');

    expect(codes).toHaveLength(2);
    for (const code of codes) expect(code.classes()).not.toContain('max-sm:sr-only');
  });

  it('keeps the chosen code on a phone and hands only the others to the screen reader', async () => {
    /*
     * Three codes do not fit a 375px row, so the unchosen ones drop to the
     * screen reader and each currency's own mark identifies its segment. The
     * chosen one keeps its word at every width: three flags in a row say which
     * currencies there are and nothing about which one is on.
     */
    const wrapper = mountSwitch(['USD', 'EUR', 'RUB']);
    await flushPromises();

    const segments = wrapper.get('[data-testid="currency-switch"]').findAll('button');
    expect(segments).toHaveLength(3);

    for (const segment of segments) {
      const code = segment.get('span.font-mono');
      const chosen = segment.attributes('aria-pressed') === 'true';
      expect(code.classes().includes('max-sm:sr-only'), code.text()).toBe(!chosen);
    }
  });

  /*
   * The whole point of the control, and it may not rest on colour alone: the
   * chosen segment is raised onto its own surface and its code is set heavier.
   */
  it('marks the chosen segment by surface and weight, not by colour alone', async () => {
    const wrapper = mountSwitch();
    await flushPromises();

    const chosen = wrapper
      .get('[data-testid="currency-switch"]')
      .findAll('button')
      .find((b) => b.attributes('aria-pressed') === 'true')!;

    expect(chosen.get('span.font-mono').classes()).toContain('font-semibold');
    /* The raised surface is a sibling of the label, laid behind it. */
    expect(chosen.get('[data-slot="currency-plate"]').classes()).toEqual(
      expect.arrayContaining(['bg-surface-raised', 'ring-1', 'ring-card-edge']),
    );

    const others = wrapper
      .get('[data-testid="currency-switch"]')
      .findAll('button')
      .filter((b) => b.attributes('aria-pressed') === 'false');
    for (const other of others) {
      expect(other.find('[data-slot="currency-plate"]').exists()).toBe(false);
      expect(other.get('span.font-mono').classes()).not.toContain('font-semibold');
    }
  });

  it('is named by its code once: the mark beside it says nothing', async () => {
    const wrapper = mountSwitch(['USD', 'EUR']);
    await flushPromises();
    for (const button of wrapper.findAll('button')) {
      const spoken = button.element.cloneNode(true) as HTMLElement;
      spoken.querySelectorAll('[aria-hidden="true"]').forEach((el) => el.remove());
      expect(spoken.textContent?.trim()).toMatch(/^(USD|EUR)$/);
    }
  });

  it('holds currencies and nothing else', async () => {
    const wrapper = mountSwitch();
    expect(wrapper.findAll('a')).toHaveLength(0);
  });

  /**
   * One plate that goes over to the pressed segment. It is moved by the browser
   * alone: a library that matched it across screens kept every Home in memory.
   */
  describe('the plate under the selected currency', () => {
    const device = () =>
      (
        window as unknown as {
          happyDOM: { settings: { device: { prefersReducedMotion: string } } };
        }
      ).happyDOM.settings.device;
    const plate = (w: ReturnType<typeof mountSwitch>) => w.findAll('[data-slot="currency-plate"]');
    let slid: Keyframe[][] = [];
    /** Two segments, 60px and 40px wide, one after the other. */
    const measured = () =>
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        const first = this.closest('button')?.previousElementSibling === null;
        return first ? new DOMRect(0, 0, 60, 36) : new DOMRect(62, 0, 40, 36);
      });
    beforeEach(() => {
      slid = [];
      Element.prototype.animate = function (frames) {
        slid.push(frames as Keyframe[]);
        return {} as Animation;
      };
      measured();
    });
    afterEach(() => {
      vi.restoreAllMocks();
      device().prefersReducedMotion = 'no-preference';
    });

    it('goes from where it stood, and stands under the pressed one', async () => {
      const w = mountSwitch();
      await flushPromises();
      expect(slid).toEqual([]);

      const [, second] = w.findAll('button');
      await second!.trigger('click');
      expect(plate(w)).toHaveLength(1);
      expect(second!.element.contains(plate(w)[0]!.element)).toBe(true);
      expect(slid).toEqual([
        [{ transform: 'translateX(-62px) scaleX(1.5)' }, { transform: 'none' }],
      ]);
    });

    it('is there at once under reduced motion', async () => {
      device().prefersReducedMotion = 'reduce';
      const w = mountSwitch();
      await flushPromises();
      const [, second] = w.findAll('button');
      await second!.trigger('click');
      expect(second!.element.contains(plate(w)[0]!.element)).toBe(true);
      expect(slid).toEqual([]);
    });
  });
});
