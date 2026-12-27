import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { Motion, MotionConfig } from 'motion-v';
import QuickActionSheet from '../src/components/quick-action/QuickActionSheet.vue';
import { columnRise, fade, fadeUp, listStagger, scaleIn, sheetUp } from '../src/motion/presets';
import * as ui from '../src/index';

/*
 * «Reduce motion» is asked of the environment itself, the way a phone asks it:
 * happy-dom answers `matchMedia('(prefers-reduced-motion: reduce)')` from this
 * setting, so nothing here stubs the query the presets read.
 */
type Preference = 'reduce' | 'no-preference';
const device = () =>
  (window as unknown as { happyDOM: { settings: { device: { prefersReducedMotion: string } } } })
    .happyDOM.settings.device;
const prefer = (value: Preference) => {
  device().prefersReducedMotion = value;
};
afterEach(() => prefer('no-preference'));

/** A transform that leaves the element exactly where layout put it. */
const AT_REST = /^(none|translate[XY]?\(0(px)?\)|scale[XY]?\(1\))$/;

type Frame = { opacity: number; transform?: string };
type Preset = { initial: Frame; animate: Frame; exit: Frame };
const states = (p: Preset) => [p.initial, p.animate, p.exit];
const transforms = (p: Preset) =>
  states(p).flatMap((s) => (typeof s.transform === 'string' ? [s.transform] : []));

/*
 * Every preset the package hands out, picked from its public surface rather
 * than listed by hand, so a preset added later meets these tests without anyone
 * remembering to add it. `listStagger` is a preset per row: a few rows stand in.
 */
const isPreset = (v: unknown): v is Preset =>
  typeof v === 'object' && v !== null && 'initial' in v && 'animate' in v && 'exit' in v;
const exported = Object.entries(ui as Record<string, unknown>).filter(
  (entry): entry is [string, Preset] => isPreset(entry[1]),
);
const presets: [string, () => Preset][] = [
  ...exported.map(([name, p]): [string, () => Preset] => [name, () => p]),
  ...[0, 3, 12].map((i): [string, () => Preset] => [`listStagger(${i})`, () => listStagger(i)]),
  ...[0, 11].map((i): [string, () => Preset] => [`columnRise(${i})`, () => columnRise(i)]),
];

describe('the motion presets', () => {
  it('are all found on the package’s surface', () => {
    expect(exported.map(([name]) => name).sort()).toEqual(['fade', 'fadeUp', 'scaleIn', 'sheetUp']);
  });

  /*
   * The control for everything below: with no preference stated, the presets
   * do move, so «at rest» is a claim the check can actually fail.
   */
  it.each([
    ['fadeUp', () => fadeUp],
    ['scaleIn', () => scaleIn],
    ['sheetUp', () => sheetUp],
    ['listStagger(0)', () => listStagger(0)],
    ['columnRise(0)', () => columnRise(0)],
  ] as const)('%s moves when nobody asked otherwise', (_, preset) => {
    prefer('no-preference');
    expect(transforms(preset()).some((t) => !AT_REST.test(t))).toBe(true);
  });

  /*
   * A chart's columns rise from the baseline they stand on, one after another
   * from January to December, and never from nothing: the shortest start is
   * still most of the column, so the rise reads as settling, not as growing.
   */
  it('lets a column rise from its baseline, from most of its height, in order', () => {
    prefer('no-preference');
    const first = columnRise(0);
    expect(first.initial.transform).toMatch(/^scaleY\(0\.[5-9]\d*\)$/);
    expect(first.animate.transform).toBe('scaleY(1)');
    const delay = (i: number) =>
      (columnRise(i) as { transition: { delay: number } }).transition.delay;
    expect(delay(1)).toBeGreaterThan(delay(0));
    expect(delay(11)).toBeGreaterThan(delay(5));
    expect(delay(11)).toBeLessThanOrEqual(0.4);
  });

  describe('when the person asked for reduced motion', () => {
    /*
     * Someone who gets sick from animation turned this on. Nothing slides and
     * nothing grows: every state a preset passes through, leaving included,
     * holds the element where it already stands.
     */
    it.each(presets)('%s neither shifts nor scales', (_, preset) => {
      prefer('reduce');
      for (const t of transforms(preset())) expect(t).toMatch(AT_REST);
    });

    /* Gentler, not absent: the element still fades in and out. */
    it.each(presets)('%s still fades', (_, preset) => {
      prefer('reduce');
      const p = preset();
      expect(p.initial.opacity).toBe(0);
      expect(p.animate.opacity).toBe(1);
      expect(p.exit.opacity).toBe(0);
    });

    /* Rows that wait their turn are a sequence to watch, which is what was turned off. */
    it.each([
      ['listStagger', listStagger],
      ['columnRise', columnRise],
    ] as const)('%s brings every row at once', (_, preset) => {
      const delay = (i: number) =>
        (preset(i) as { transition: { delay?: number } }).transition.delay ?? 0;
      prefer('no-preference');
      expect(delay(5)).toBeGreaterThan(0);
      prefer('reduce');
      for (const i of [0, 1, 5, 12]) expect(delay(i)).toBe(0);
    });

    it('leaves `fade` exactly as it was, since it never moved', () => {
      prefer('reduce');
      expect(transforms(fade)).toEqual([]);
    });
  });
});

/*
 * The same promise, checked where it is kept: on the element motion-v draws.
 * `MotionConfig reduced-motion="user"` wraps everything, as `App.vue` does, so
 * these fail if the presets lean on it and it lets a transform through.
 */
describe('an element drawn with a preset, under reduced motion', () => {
  const drawnTransforms = async (template: string, selector: string) => {
    prefer('reduce');
    const host = {
      components: { Motion, MotionConfig, QuickActionSheet },
      setup: () => ({ fadeUp, scaleIn, listStagger }),
      template: `<MotionConfig reduced-motion="user">${template}</MotionConfig>`,
    };
    const w = mount(host, { attachTo: document.body });
    const el = () => document.body.querySelector<HTMLElement>(selector)!;
    await nextTick();
    const seen = [el().style.transform];
    await vi.waitFor(
      () => {
        seen.push(el().style.transform);
        expect(el().style.opacity).toBe('1');
      },
      { interval: 5, timeout: 2000 },
    );
    w.unmount();
    return seen.filter(Boolean);
  };

  it.each([
    ['fadeUp', '<Motion v-bind="fadeUp" data-test="m" />'],
    ['scaleIn', '<Motion v-bind="scaleIn" data-test="m" />'],
    ['listStagger', '<Motion v-bind="listStagger(2)" data-test="m" />'],
  ])('%s appears where it stands', async (_, template) => {
    const seen = await drawnTransforms(template, '[data-test="m"]');
    for (const t of seen) expect(t).toMatch(AT_REST);
  });

  /* The sheet from the report: it used to rise 24px whatever the setting said. */
  it('the quick-action sheet opens in place', async () => {
    const seen = await drawnTransforms(
      `<QuickActionSheet
        :open="true"
        title="Остаток"
        amount="0"
        code="RUB"
        amount-label="Сумма"
        confirm-label="Сохранить"
        close-label="Закрыть"
      />`,
      '[data-slot="quick-action-sheet"]',
    );
    expect(seen.length).toBeGreaterThan(0);
    for (const t of seen) expect(t).toMatch(AT_REST);
  });
});
