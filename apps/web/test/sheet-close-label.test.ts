// @vitest-environment node
// Reads the sources rather than mounting every sheet: under happy-dom
// `import.meta.url` is served over http and the lookup cannot resolve.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../src', import.meta.url));

/** Every `.vue` file under `src`, by its path relative to it. */
const vueFiles = (readdirSync(root, { recursive: true }) as string[]).filter((f) =>
  f.endsWith('.vue'),
);

/**
 * The opening tag of each `<SheetContent>` in a file. A `>` inside a quoted
 * attribute value — an arrow function in a handler — does not end the tag.
 */
function sheetContentTags(source: string): string[] {
  const tags: string[] = [];
  for (
    let at = source.indexOf('<SheetContent');
    at !== -1;
    at = source.indexOf('<SheetContent', at + 1)
  ) {
    let quote: string | null = null;
    let end = at;
    for (; end < source.length; end += 1) {
      const c = source[end];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
    }
    tags.push(source.slice(at, end + 1));
  }
  return tags;
}

const sheets = vueFiles.flatMap((file) =>
  sheetContentTags(readFileSync(join(root, file), 'utf8')).map((tag) => ({ file, tag })),
);

describe("the cross on the app's sheets", () => {
  it('finds the sheets it is about', () => {
    /* An empty list would let the check below pass over nothing. */
    expect(sheets.length).toBeGreaterThan(0);
  });

  /* A tag cut short at the arrow of a handler would hide every attribute written after it. */
  it('reads a tag to its end past an arrow function in a handler', () => {
    const [tag] = sheetContentTags(
      `<SheetContent @close-auto-focus="(e: Event) => e.preventDefault()" :close-label="t('sheet.close')">x</SheetContent>`,
    );
    expect(tag).toMatch(/:close-label="t\('sheet\.close'\)">$/);
  });

  /*
   * The design system names its cross in English because it has no
   * translations of its own; the app hands over the word. A sheet that keeps
   * the cross and forgets to would say "Close" to a screen reader in a Russian
   * interface.
   */
  it.each(sheets)('$file names its cross in the language of the interface', ({ tag }) => {
    if (/:show-close-button="false"/.test(tag)) return;
    expect(tag).toMatch(/:close-label="t\('sheet\.close'\)"/);
  });
});
