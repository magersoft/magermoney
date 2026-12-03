import { h } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../src/components/ui/dropdown-menu';
import { contrast, paint, surfaces, themes, tint, type Layer, type Theme } from './support/paint';

/**
 * A menu item is highlighted by focus: Reka moves focus onto the item under
 * the pointer as well as onto the one the arrow keys reach, so `focus:` is
 * the state both hands see. A destructive item has to stay red in it — the
 * red is what says the action destroys something — and its red has to read
 * at AA on the tint the highlight lays under it, over the popover.
 *
 * Several of the item's utilities paint its text and its background at once,
 * and the browser keeps the most specific. So this file resolves them the way
 * the cascade does rather than reading one class: every variant is one more
 * selector (`focus:` a pseudo-class, `data-[variant=…]:` an attribute), and
 * `dark:` adds none, because it is a `:where()` in `index.css`; on a tie the
 * `dark:` copy wins in the dark theme, as Tailwind emits it later.
 */

type Rendered = { classes: string[]; variant: string | null };

/** The item as Reka renders it inside an open menu. */
const render = async (props: Record<string, unknown>): Promise<Rendered> => {
  const wrapper = mount(
    {
      render: () =>
        h(DropdownMenu, { open: true }, () => [
          h(DropdownMenuTrigger, null, () => 'Счёт'),
          h(DropdownMenuContent, null, () => h(DropdownMenuItem, props, () => 'Удалить счёт')),
        ]),
    },
    { attachTo: document.body },
  );
  await flushPromises();
  const item = document.querySelector('[data-slot="dropdown-menu-item"]');
  if (!item) throw new Error('the open menu rendered no item');
  const rendered = { classes: [...item.classList], variant: item.getAttribute('data-variant') };
  wrapper.unmount();
  return rendered;
};

type Candidate = { name: string; layer: Layer; specificity: number; dark: boolean };

/** What the item's own utilities of a family paint it, focused or not, in a theme. */
const painted = (item: Rendered, family: 'text' | 'bg', theme: Theme, focused: boolean) => {
  const candidates = item.classes.flatMap((utility): Candidate[] => {
    const variants = utility.split(':');
    const base = variants.pop() ?? '';
    const match = base.match(new RegExp(`^${family}-([a-z-]+?)(?:/(\\d+))?$`));
    const name = match?.[1];
    if (!name) return [];
    const layer = tint(theme, name, match[2] === undefined ? 1 : Number(match[2]) / 100);
    if (!layer) return [];
    let specificity = 1;
    let dark = false;
    for (const variant of variants) {
      const data = variant.match(/^(not-)?data-\[variant=(\w+)\]$/);
      if (variant === 'dark') {
        if (theme !== 'dark') return [];
        dark = true;
      } else if (variant === 'focus') {
        if (!focused) return [];
        specificity += 1;
      } else if (data) {
        const negated = data[1] !== undefined;
        if ((item.variant === data[2]) === negated) return [];
        specificity += 1;
      } else {
        /* A state this file does not enter, or a rule for the item's children (`*:`, `**:`). */
        return [];
      }
    }
    return [{ name, layer, specificity, dark }];
  });
  const rank = (c: Candidate) => c.specificity * 2 + (c.dark ? 1 : 0);
  const top = Math.max(...candidates.map(rank));
  const winners = candidates.filter((c) => rank(c) === top);
  const distinct = new Set(winners.map((c) => `${c.name}@${c.layer[1]}`));
  if (distinct.size > 1)
    throw new Error(
      `${[...distinct].join(' and ')} tie for the item's ${family}: the order Tailwind emits them decides`,
    );
  return winners[0];
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the destructive menu item', () => {
  it.each(themes)('stays red when it is focused or under the pointer, in %s', async (theme) => {
    const item = await render({ variant: 'destructive' });
    expect(painted(item, 'text', theme, true)?.name).toBe('destructive');
  });

  it.each(themes)('reads at AA on its own highlight, in %s', async (theme) => {
    const item = await render({ variant: 'destructive' });
    const popover = surfaces(theme).sheet;
    const label = painted(item, 'text', theme, true);
    const highlight = painted(item, 'bg', theme, true);
    if (!label || !highlight) throw new Error('the focused item paints no label or no highlight');
    const under = paint([...popover, highlight.layer]);
    expect(
      contrast(paint([...popover, highlight.layer, label.layer]), under),
    ).toBeGreaterThanOrEqual(4.5);
  });

  /*
   * Why a screen asks for the variant instead of colouring the item: a plain
   * `text-destructive` is one class, and the item's own `focus:` accent is a
   * class and a pseudo-class, so the moment the item is highlighted it turns
   * the link blue. The account menu's delete did exactly that.
   */
  it.each(themes)(
    'loses its red to the highlight when only coloured by a class, in %s',
    async (theme) => {
      const item = await render({ class: 'text-destructive' });
      expect(painted(item, 'text', theme, false)?.name).toBe('destructive');
      expect(painted(item, 'text', theme, true)?.name).toBe('accent-foreground');
    },
  );
});
