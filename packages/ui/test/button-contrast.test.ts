// @vitest-environment node
// Reads the stylesheets and the variant classes rather than mounting anything;
// see tokens-contrast.test.ts.
import { describe, expect, it } from 'vitest';
import { buttonVariants } from '../src/components/ui/button';
import { cn } from '../src/lib/utils';
import {
  alphaOf,
  colour,
  contrast,
  eightBit,
  formPlacements,
  mutedInk,
  paint,
  placements,
  colourOf,
  required,
  srgb,
  surfaces,
  themes,
  token,
  tint,
  type Layer,
  type Theme,
} from './support/paint';

/**
 * A button's label is not read against a token. It is read against the pixel
 * the browser paints: the button's translucent fill laid over whatever the
 * button stands on — the canvas, a card, a sheet, the tinted footer of a
 * confirmation dialog. `tokens-contrast.test.ts` proves the red on the bare
 * surfaces; on its own 10 % tint, under the dialog footer's grey, the old red
 * read 3.99:1 in the light theme and 3.28:1 in the dark, and nothing there
 * could see it.
 *
 * So this file composites what the button actually draws. It takes the classes
 * from `cn(buttonVariants(...))` — the string `Button` and `AlertDialogAction`
 * render — and the values from `tokens.css`, `index.css` and the dialog footer,
 * through the model in `support/paint.ts`.
 */

type Variant = 'default' | 'outline' | 'secondary' | 'ghost' | 'link' | 'destructive';
const variants: Variant[] = ['default', 'outline', 'secondary', 'ghost', 'link', 'destructive'];

/** The classes a variant renders, after `cn` has resolved the base against it. */
const classesOf = (variant: Variant) => cn(buttonVariants({ variant })).split(/\s+/);

describe('the destructive button', () => {
  const classes = classesOf('destructive');

  it('sets its label in the destructive colour', () => {
    expect(classes).toContain('text-destructive');
    expect(classes.some((c) => /^dark:text-/.test(c))).toBe(false);
  });

  const label = (theme: Theme) => eightBit(srgb(colour(theme, 'destructive')));
  const fill = (theme: Theme, under: readonly Layer[], state: '' | 'hover:') => {
    const rest = required(alphaOf(classes, theme, '', 'bg-destructive'), 'fill');
    const alpha = state === '' ? rest : (alphaOf(classes, theme, state, 'bg-destructive') ?? rest);
    return paint([...under, [colour(theme, 'destructive'), alpha]]);
  };

  it.each(placements)('clears AA at rest, in %s, on the %s', (theme, surface) => {
    const under = surfaces(theme)[surface];
    expect(contrast(label(theme), fill(theme, under, ''))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(placements)('clears AA under the pointer, in %s, on the %s', (theme, surface) => {
    const under = surfaces(theme)[surface];
    expect(contrast(label(theme), fill(theme, under, 'hover:'))).toBeGreaterThanOrEqual(4.5);
  });
});

/*
 * The app also paints a ghost button red (`variant="ghost" class="text-destructive"`)
 * for the delete action in a sheet or at the foot of a form. Its fill appears
 * only under the pointer, and that is where its margin goes.
 */
describe('the ghost button painted red', () => {
  const classes = classesOf('ghost');

  it.each(formPlacements)('clears AA under the pointer, in %s, on the %s', (theme, surface) => {
    const under = surfaces(theme)[surface];
    const alpha = required(alphaOf(classes, theme, 'hover:', 'bg-muted'), 'hover fill');
    const hovered = paint([...under, [token(`mm-${theme}-ink`), mutedInk * alpha]]);
    const label = eightBit(srgb(colour(theme, 'destructive')));
    expect(contrast(label, hovered)).toBeGreaterThanOrEqual(4.5);
  });
});

/*
 * A press that is being answered keeps the surface of a finger on it, and the words of
 * the wait stand on that surface for as long as it takes: it is read, not passed over.
 */
describe('a button that waits for its answer', () => {
  /* The labels the app gives a ghost button: its own, the accent of a bar and the red of a deletion. */
  const labels = {
    outline: ['foreground'],
    secondary: ['secondary-foreground'],
    destructive: ['destructive'],
    ghost: ['foreground', 'accent-foreground', 'destructive'],
  } as const;
  const inkOf = (theme: Theme, name: string) => {
    const layer = tint(theme, name);
    if (!layer) throw new Error(`${name} is not a colour`);
    return eightBit(srgb(layer[0]));
  };
  /** The words of the wait: the label's colour, with the ink the variant mixes into it. */
  const waitingInk = (theme: Theme, name: string, classes: readonly string[]) => {
    const share = classes
      .join(' ')
      .match(/button-pending\]\]:text-\[color-mix\(in_oklab,currentcolor_(\d+)%/)?.[1];
    if (!share) return inkOf(theme, name);
    const lab = (token: string) => {
      const [l, c, h] = tint(theme, token)![0];
      const turn = (h * Math.PI) / 180;
      return [l, c * Math.cos(turn), c * Math.sin(turn)] as const;
    };
    const [from, to] = [lab(name), lab('foreground')];
    const [l, a, b] = from.map((v, i) => v + (to[i]! - v) * (1 - Number(share) / 100)) as [
      number,
      number,
      number,
    ];
    return eightBit(srgb([l, Math.hypot(a, b), (Math.atan2(b, a) * 180) / Math.PI]));
  };
  const cases = (Object.keys(labels) as (keyof typeof labels)[]).flatMap((variant) =>
    labels[variant].flatMap((label) =>
      formPlacements.map(([theme, surface]) => [variant, label, theme, surface] as const),
    ),
  );

  it.each(cases)('%s keeps %s at AA, in %s, on the %s', (variant, label, theme, surface) => {
    const fill = colourOf(classesOf(variant), theme, 'data-pending:', 'bg');
    if (!fill) throw new Error('the press leaves no surface');
    const words = waitingInk(theme, label, classesOf(variant));
    const under = paint([...surfaces(theme)[surface], fill]);
    expect(contrast(words, under)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(themes)('the primary one darkens under its label, in %s', (theme) => {
    const share = classesOf('default')
      .join(' ')
      .match(/data-pending:shadow-\[inset_0_0_0_999px_rgb\(0_0_0\/([\d.]+)\)\]/)?.[1];
    const black = [0, 0, 0] as const;
    const fill = paint([
      [colour(theme, 'primary'), 1],
      [black, required(share === undefined ? undefined : Number(share), 'shade')],
    ]);
    expect(contrast(inkOf(theme, 'primary-foreground'), fill)).toBeGreaterThanOrEqual(4.6);
  });
});

/*
 * The same red is the colour of an error message under a field, on whichever
 * surface the form is laid out.
 */
describe('the destructive colour as error text', () => {
  it.each(formPlacements)('clears AA bare, in %s, on the %s', (theme, surface) => {
    const label = eightBit(srgb(colour(theme, 'destructive')));
    expect(contrast(label, paint(surfaces(theme)[surface]))).toBeGreaterThanOrEqual(4.5);
  });
});

/*
 * The primary button is opaque, so its pair is just foreground on fill — but
 * it has to clear the line with room to spare, not on it: the 8-bit pixel is
 * what is read, and a pair that computes at 4.51 can paint at 4.499. A tenth
 * above the line is the margin.
 */
describe('the primary button', () => {
  const classes = classesOf('default');

  it.each(themes)('carries its label well clear of AA, in %s', (theme) => {
    expect(classes).toContain('bg-primary');
    expect(classes).toContain('text-primary-foreground');
    const fg = eightBit(srgb(colour(theme, 'primary-foreground')));
    const bg = paint([[colour(theme, 'primary'), 1]]);
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.6);
  });
});

/*
 * The link button has no fill, so its label is read straight off the surface it
 * stands on — the canvas of the sign-in screen, a card, a sheet. Text on a bare
 * surface is what the text roles are for; the brand fill that `text-primary`
 * paints is the colour `tokens-contrast.test.ts` keeps out of them, and as a
 * label it read 4.40:1 on the light canvas and 2.71:1 on a dark sheet.
 */
describe('the link button', () => {
  const classes = classesOf('link');

  it.each(formPlacements)('sets its label at AA, in %s, on the %s', (theme, surface) => {
    const layer = colourOf(classes, theme, '', 'text');
    if (!layer) throw new Error('the link variant sets no text colour');
    const label = eightBit(srgb(layer[0]));
    expect(contrast(label, paint(surfaces(theme)[surface]))).toBeGreaterThanOrEqual(4.5);
  });
});

/*
 * Every variant's keyboard focus. WCAG 1.4.11 asks 3:1 of the indicator against
 * both its neighbours: what is inside it and the surface outside it. Inside is
 * the button's own fill when the ring sits flush against the button, and the
 * surface again when an outline stands off it across a gap — the gap is
 * transparent, which is what lets one ring colour work on a blue button and a
 * grey one alike. A flush ring in the brand blue around the brand-blue button
 * is the case that cannot work: 1.03:1.
 */
describe('the focus ring of every variant', () => {
  const width = (classes: readonly string[], family: string) => {
    if (classes.includes(`focus-visible:${family}`)) return 1;
    const hit = classes
      .map((c) => c.match(new RegExp(`^focus-visible:${family}-(\\d+)$`)))
      .find(Boolean);
    return hit ? Number(hit[1]) : 0;
  };

  /** What the variant lays under its label, over whatever the button stands on. */
  const fillOf = (classes: readonly string[], theme: Theme, under: readonly Layer[]) => {
    const fill = colourOf(classes, theme, '', 'bg');
    return fill ? [...under, fill] : under;
  };

  /*
   * What the browser draws on :focus-visible. An outline needs a style as well
   * as a width: `outline-none` on the button sets the style to none, and in
   * Tailwind 4 `focus-visible:outline-2` only sets the width — without
   * `focus-visible:outline-solid` beside it nothing is drawn. An outline with
   * no colour of its own takes the base layer's `outline-ring/50`.
   */
  const indicatorOf = (classes: readonly string[], theme: Theme) => {
    const styled =
      !classes.includes('outline-none') ||
      classes.some((c) => /^focus-visible:outline-(solid|dashed|dotted|double)$/.test(c));
    const outline = width(classes, 'outline');
    if (styled && outline > 0) {
      const gap = classes.map((c) => c.match(/^focus-visible:outline-offset-(\d+)$/)).find(Boolean);
      const layer =
        colourOf(classes, theme, 'focus-visible:', 'outline') ?? tint(theme, 'ring', 0.5);
      if (!layer) throw new Error('--color-ring is not a colour in index.css');
      return { layer, width: outline, gap: gap ? Number(gap[1]) : 0 };
    }
    const ring = width(classes, 'ring');
    const layer = colourOf(classes, theme, 'focus-visible:', 'ring');
    return ring > 0 && layer ? { layer, width: ring, gap: 0 } : undefined;
  };

  const cases = variants.flatMap((variant) =>
    placements.map(([theme, surface]) => [variant, theme, surface] as const),
  );

  it.each(cases)(
    '%s: the ring clears 3:1 to what is inside it and to the surface, in %s, on the %s',
    (variant, theme, surface) => {
      const classes = classesOf(variant);
      const ring = indicatorOf(classes, theme);
      if (!ring) throw new Error(`the ${variant} variant draws nothing on :focus-visible`);
      expect(ring.width, 'ring width in px').toBeGreaterThanOrEqual(2);
      const under = surfaces(theme)[surface];
      const band = paint([...under, ring.layer]);
      const outside = paint(under);
      const inside = ring.gap > 0 ? outside : paint(fillOf(classes, theme, under));
      expect(contrast(band, inside), 'against what is inside the ring').toBeGreaterThanOrEqual(3);
      expect(contrast(band, outside), 'against the surface').toBeGreaterThanOrEqual(3);
    },
  );
});
