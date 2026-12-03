// @vitest-environment node
// Reads the sources rather than mounting every screen: the rule is about which
// utilities the app writes, wherever it writes them.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../src', import.meta.url));

/** Every file under `src` that can carry a class: templates, scripts, styles. */
const sources = (readdirSync(root, { recursive: true }) as string[]).filter((f) =>
  /\.(vue|ts|css)$/.test(f),
);

/**
 * `primary` is the brand fill: what a button or a checkbox is filled with, with
 * `primary-foreground` set on top. As the colour of text or of an icon it has
 * no fill under it and is read straight off the surface, where it is under AA
 * (`packages/ui/test/tokens-contrast.test.ts` keeps it out of the text roles).
 * Text and icons on a surface take a text role — `accent-foreground` for a
 * link. Any state prefix and any alpha count; the fill and its own label do
 * not.
 */
const brandFillAsInk = /(?<![\w-])(?:text|fill|stroke)-primary(?:\/\d+)?(?![\w-])/g;

describe('the brand fill as the colour of text or an icon', () => {
  it('finds the sources it is about', () => {
    /* An empty list would let the check below pass over nothing. */
    expect(sources.length).toBeGreaterThan(50);
  });

  it('is told apart from the fill and from the label set on the fill', () => {
    expect(
      'hover:text-primary/80 [&_svg]:fill-primary stroke-primary!'.match(brandFillAsInk),
    ).toHaveLength(3);
    expect(
      'bg-primary text-primary-foreground accent-primary ring-primary hover:bg-primary/90'.match(
        brandFillAsInk,
      ),
    ).toBeNull();
  });

  it('colours no text and no icon in the app', () => {
    const found = sources.flatMap((file) =>
      (readFileSync(join(root, file), 'utf8').match(brandFillAsInk) ?? []).map(
        (utility) => `${file}: ${utility}`,
      ),
    );
    expect(found).toEqual([]);
  });
});
