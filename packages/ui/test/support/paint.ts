/**
 * What the browser paints, computed from the same sources it renders from.
 *
 * A control is not read against a token. It is read against the pixel the
 * browser paints: translucent fills laid over whatever the control stands on —
 * the canvas, a card, a sheet, the tinted footer of a confirmation dialog. So
 * the contrast tests composite layers rather than compare two tokens, and they
 * take every value from `tokens.css`, `index.css` and the components, so a
 * change to any of them is measured rather than duplicated into a test.
 *
 * Two rules make the numbers the browser's rather than the theory's. Layers are
 * blended in gamma-encoded sRGB, which is what Chromium does, and the result is
 * cut to 8 bits, which is what the screen holds: the blue under the primary
 * button computes to 4.513:1 and paints #3972e1, which reads 4.499:1. And no
 * ratio is rounded before it is compared — 4.499 is not 4.5. Against the
 * Chromium pixel this model lands within 0.07, on the low side where the
 * margin is thinnest.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A file of this package, by its path from the package root. Resolved as a
 * path rather than as `new URL(path, import.meta.url)`: under happy-dom Vite
 * rewrites that form into a URL on its dev server, and a test that mounts a
 * component could not read the stylesheet next to it.
 */
export const readSource = (path: string) =>
  readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../..', path), 'utf8');

const tokens = readSource('src/styles/tokens.css');
const entry = readSource('src/styles/index.css');
const footer = readSource('src/components/ui/alert-dialog/AlertDialogFooter.vue');

export type Theme = 'light' | 'dark';
export type Oklch = readonly [l: number, c: number, h: number];
export type Rgb = readonly [r: number, g: number, b: number];
/** A layer is a colour at an alpha; a stack is painted bottom-up. */
export type Layer = readonly [colour: Oklch, alpha: number];

export const themes: Theme[] = ['light', 'dark'];

export const token = (name: string): Oklch => {
  const match = tokens.match(
    new RegExp(`--${name}:\\s*oklch\\(([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)\\)`),
  );
  if (!match) throw new Error(`--${name} is not declared as a literal oklch() in tokens.css`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

/** A shadcn variable (`--destructive`) to the palette role it points at (`destructive`). */
export const role = (variable: string): string => {
  const match = entry.match(new RegExp(`--${variable}:\\s*var\\(--mm-([\\w-]+)\\)`));
  const name = match?.[1];
  if (!name) throw new Error(`--${variable} does not point at an --mm-* role in index.css`);
  return name;
};

/** The colour a shadcn variable takes in a theme. */
export const colour = (theme: Theme, variable: string) => token(`mm-${theme}-${role(variable)}`);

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
export const srgb = (c: Oklch): Rgb =>
  linearRgb(c).map((ch) => encode(Math.min(1, Math.max(0, ch)))) as unknown as Rgb;
export const eightBit = (rgb: Rgb): Rgb =>
  rgb.map((v) => Math.round(v * 255) / 255) as unknown as Rgb;

export const paint = (stack: readonly Layer[]): Rgb =>
  eightBit(
    stack.reduce<Rgb>(
      (under, [c, alpha]) =>
        srgb(c).map((ch, i) => ch * alpha + (under[i] ?? 0) * (1 - alpha)) as unknown as Rgb,
      [0, 0, 0],
    ),
  );

const luminance = ([r, g, b]: Rgb) => 0.2126 * decode(r) + 0.7152 * decode(g) + 0.0722 * decode(b);
/** The WCAG ratio, unrounded. */
export const contrast = (a: Rgb, b: Rgb) => {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The alpha a utility paints in a theme and a state: `bg-destructive/10` is
 * 0.1, a bare `ring-destructive` is 1, and a `dark:` copy overrides the plain
 * one in the dark theme, as it does in the cascade. `undefined` when the
 * classes have no such utility at all.
 */
export const alphaOf = (
  classes: readonly string[],
  theme: Theme,
  state: string,
  utility: string,
) => {
  const find = (prefix: string) => {
    const pattern = new RegExp(`^${escape(prefix + state + utility)}(?:/(\\d+))?$`);
    const hit = classes.map((c) => c.match(pattern)).find(Boolean);
    return hit ? (hit[1] === undefined ? 1 : Number(hit[1]) / 100) : undefined;
  };
  return (theme === 'dark' ? find('dark:') : undefined) ?? find('');
};

export const required = (alpha: number | undefined, what: string) => {
  if (alpha === undefined) throw new Error(`the classes paint no ${what}`);
  return alpha;
};

/** `--muted` is ink mixed into transparency; its percentage is the alpha. */
export const mutedInk = (() => {
  const match = entry.match(
    /--muted:\s*color-mix\(in oklab, var\(--mm-ink\) (\d+)%, transparent\)/,
  );
  if (!match) throw new Error('--muted is no longer ink mixed into transparency in index.css');
  return Number(match[1]) / 100;
})();
/**
 * A Tailwind colour name (`destructive`, `surface-sunken`, `accent`) as the
 * layer it paints at a utility's alpha, in a theme. `--color-<name>` in
 * `index.css` points at a palette role directly or through a shadcn variable,
 * and a shadcn variable is either a role or a role mixed into transparency —
 * `--muted` is 5 % ink, `--accent` 10 % accent — which paints as that role at
 * the mix's share. `undefined` when the name is not a colour: `bg-clip-padding`
 * is a background utility too.
 */
export const tint = (theme: Theme, name: string, alpha = 1): Layer | undefined => {
  const palette = entry.match(new RegExp(`--color-${name}:\\s*var\\(--mm-([\\w-]+)\\)`))?.[1];
  if (palette) return [token(`mm-${theme}-${palette}`), alpha];
  if (!new RegExp(`--color-${name}:\\s*var\\(--${name}\\)`).test(entry)) return undefined;
  const mix = entry.match(
    new RegExp(
      `--${name}:\\s*color-mix\\(in oklab, var\\(--mm-([\\w-]+)\\) (\\d+)%, transparent\\)`,
    ),
  );
  if (mix) return [token(`mm-${theme}-${mix[1]}`), (Number(mix[2]) / 100) * alpha];
  return [colour(theme, name), alpha];
};

/**
 * The last utility of a family (`bg`, `ring`, `outline`) under a prefix that
 * names a colour, as a layer in a theme. A `dark:` copy wins in the dark
 * theme, as it does in the cascade.
 */
export const colourOf = (
  classes: readonly string[],
  theme: Theme,
  state: string,
  family: string,
): Layer | undefined => {
  const last = (prefix: string) =>
    classes
      .map((c) =>
        c.match(new RegExp(`^${escape(prefix + state + family)}-([a-z-]+?)(?:/(\\d+))?$`)),
      )
      .map((m) => m && tint(theme, m[1] ?? '', m[2] === undefined ? 1 : Number(m[2]) / 100))
      .filter((layer): layer is Layer => layer !== undefined && layer !== null)
      .at(-1);
  return (theme === 'dark' ? last('dark:') : undefined) ?? last('');
};

const footerShare = (() => {
  const match = footer.match(/\bbg-muted\/(\d+)\b/);
  if (!match) throw new Error('AlertDialogFooter no longer paints bg-muted/<alpha>');
  return Number(match[1]) / 100;
})();

/**
 * Everything a control is placed on in the app: the page canvas, a card, a
 * sheet or popover, and the footer of a confirmation dialog — a popover with
 * `bg-muted/50` over it, which in the dark theme is lighter than any surface
 * the palette declares.
 */
export const surfaceNames = ['canvas', 'card', 'sheet', 'dialog footer'] as const;
export type Surface = (typeof surfaceNames)[number];
export const surfaces = (theme: Theme): Record<Surface, readonly Layer[]> => {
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

export const placements = themes.flatMap((theme) =>
  surfaceNames.map((surface) => [theme, surface] as const),
);
/* Forms and sheets: everywhere but the dialog footer, which holds only its two buttons. */
export const formPlacements = placements.filter(([, surface]) => surface !== 'dialog footer');
