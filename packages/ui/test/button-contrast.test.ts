// @vitest-environment node
// Reads the stylesheets and the variant classes rather than mounting anything;
// see tokens-contrast.test.ts.
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buttonVariants } from '../src/components/ui/button';
import { cn } from '../src/lib/utils';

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
 * so a change to any of them is measured here rather than duplicated into it.
 *
 * Two rules make the numbers the browser's rather than the theory's. Layers are
 * blended in gamma-encoded sRGB, which is what Chromium does, and the result is
 * cut to 8 bits, which is what the screen holds: the blue under the primary
 * button computes to 4.513:1 and paints #3972e1, which reads 4.499:1. And no
 * ratio is rounded before it is compared — 4.499 is not 4.5. Against the
 * Chromium pixel this model lands within 0.07, on the low side where the
 * margin is thinnest.
 */
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const tokens = read('../src/styles/tokens.css');
const entry = read('../src/styles/index.css');
const footer = read('../src/components/ui/alert-dialog/AlertDialogFooter.vue');

type Theme = 'light' | 'dark';
type Oklch = readonly [l: number, c: number, h: number];
type Rgb = readonly [r: number, g: number, b: number];

const token = (name: string): Oklch => {
  const match = tokens.match(
    new RegExp(`--${name}:\\s*oklch\\(([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)\\)`),
  );
  if (!match) throw new Error(`--${name} is not declared as a literal oklch() in tokens.css`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

/** A shadcn variable (`--destructive`) to the palette role it points at (`negative`). */
const role = (variable: string): string => {
  const match = entry.match(new RegExp(`--${variable}:\\s*var\\(--mm-([\\w-]+)\\)`));
  const name = match?.[1];
  if (!name) throw new Error(`--${variable} does not point at an --mm-* role in index.css`);
  return name;
};

const colour = (theme: Theme, variable: string) => token(`mm-${theme}-${role(variable)}`);

/** oklch -> linear-light sRGB (Ottosson's matrices). */
const linearRgb = ([l, c, hDeg]: Oklch): Rgb => {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ];
};
const encode = (u: number) => (u <= 0.0031308 ? 12.92 * u : 1.055 * u ** (1 / 2.4) - 0.055);
const decode = (s: number) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
const srgb = (c: Oklch): Rgb =>
  linearRgb(c).map((ch) => encode(Math.min(1, Math.max(0, ch)))) as unknown as Rgb;
const eightBit = (rgb: Rgb): Rgb => rgb.map((v) => Math.round(v * 255) / 255) as unknown as Rgb;

/** A layer is a colour at an alpha; a stack is painted bottom-up. */
type Layer = readonly [colour: Oklch, alpha: number];
const paint = (stack: readonly Layer[]): Rgb =>
  eightBit(
    stack.reduce<Rgb>(
      (under, [c, alpha]) =>
        srgb(c).map((ch, i) => ch * alpha + (under[i] ?? 0) * (1 - alpha)) as unknown as Rgb,
      [0, 0, 0],
    ),
  );

const luminance = ([r, g, b]: Rgb) => 0.2126 * decode(r) + 0.7152 * decode(g) + 0.0722 * decode(b);
const contrast = (a: Rgb, b: Rgb) => {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

/** The classes a variant renders, after `cn` has resolved the base against it. */
const classesOf = (variant: 'default' | 'destructive' | 'ghost') =>
  cn(buttonVariants({ variant })).split(/\s+/);

/**
 * The alpha a utility paints in a theme and a state: `bg-destructive/10` is
 * 0.1, a bare `ring-destructive` is 1, and a `dark:` copy overrides the plain
 * one in the dark theme, as it does in the cascade. `undefined` when the
 * variant has no such utility at all.
 */
const alphaOf = (classes: readonly string[], theme: Theme, state: string, utility: string) => {
  const find = (prefix: string) => {
    const pattern = new RegExp(`^${prefix}${state}${utility}(?:/(\\d+))?$`);
    const hit = classes.map((c) => c.match(pattern)).find(Boolean);
    return hit ? (hit[1] === undefined ? 1 : Number(hit[1]) / 100) : undefined;
  };
  return (theme === 'dark' ? find('dark:') : undefined) ?? find('');
};
const required = (alpha: number | undefined, what: string) => {
  if (alpha === undefined) throw new Error(`the variant paints no ${what}`);
  return alpha;
};

/** `--muted` is ink mixed into transparency; its percentage is the alpha. */
const mutedInk = (() => {
  const match = entry.match(
    /--muted:\s*color-mix\(in oklab, var\(--mm-ink\) (\d+)%, transparent\)/,
  );
  if (!match) throw new Error('--muted is no longer ink mixed into transparency in index.css');
  return Number(match[1]) / 100;
})();
const footerShare = (() => {
  const match = footer.match(/\bbg-muted\/(\d+)\b/);
  if (!match) throw new Error('AlertDialogFooter no longer paints bg-muted/<alpha>');
  return Number(match[1]) / 100;
})();

/**
 * Everything a button is placed on in the app: the page canvas (the delete
 * buttons at the foot of a goal and an asset), a card, a sheet or popover, and
 * the footer of a confirmation dialog — a popover with `bg-muted/50` over it,
 * which in the dark theme is lighter than any surface the palette declares.
 */
const surfaceNames = ['canvas', 'card', 'sheet', 'dialog footer'] as const;
type Surface = (typeof surfaceNames)[number];
const surfaces = (theme: Theme): Record<Surface, readonly Layer[]> => {
  const raised = token(`mm-${theme}-surface-raised`);
  return {
    canvas: [[token(`mm-${theme}-bg`), 1]],
    card: [[token(`mm-${theme}-surface`), 1]],
    sheet: [[raised, 1]],
    'dialog footer': [
      [raised, 1],
      [token(`mm-${theme}-ink`), mutedInk * footerShare],
    ],
  };
};

const themes: Theme[] = ['light', 'dark'];
const placements = themes.flatMap((theme) =>
  surfaceNames.map((surface) => [theme, surface] as const),
);
/* Forms and sheets: everywhere but the dialog footer, which holds only its two buttons. */
const formPlacements = placements.filter(([, surface]) => surface !== 'dialog footer');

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

  /*
   * The focus indicator is the border and the ring outside it, one band from
   * the button's fill to the surface. WCAG 1.4.11 asks 3:1 of it against both
   * of its neighbours: the fill on the inside, the surface on the outside.
   */
  it.each(placements)(
    'shows its focus ring at 3:1 to the fill and to the surface, in %s, on the %s',
    (theme, surface) => {
      const under = surfaces(theme)[surface];
      const red = colour(theme, 'destructive');
      const inside = fill(theme, under, '');
      const outside = paint(under);
      for (const utility of ['ring-destructive', 'border-destructive']) {
        const alpha = required(alphaOf(classes, theme, 'focus-visible:', utility), utility);
        const band = paint([...under, [red, alpha]]);
        expect(contrast(band, inside), `${utility} against the fill`).toBeGreaterThanOrEqual(3);
        expect(contrast(band, outside), `${utility} against the surface`).toBeGreaterThanOrEqual(3);
      }
    },
  );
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
