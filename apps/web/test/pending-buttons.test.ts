// @vitest-environment node
// Reads the templates: a new screen gets the look of a wait from the common button, and has
// to say in words what it waits for (TASK-204).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../src', import.meta.url));
const templates = (readdirSync(root, { recursive: true }) as string[])
  .filter((f) => f.endsWith('.vue'))
  .map((file) => ({ file, text: readFileSync(join(root, file), 'utf8') }));

/** An opening tag with its attributes: a `>` inside a value does not end it. */
const tags = (text: string, name: string) =>
  text.match(new RegExp(`<(?:${name})(?=\\s)(?:"[^"]*"|'[^']*'|[^>"'])*>`, 'g')) ?? [];

const silent = (text: string) => [
  ...tags(text, 'Button|SelectRow|CurrencySelect')
    .filter((tag) => /\s:pending=/.test(tag))
    .filter((tag) => !/\s:pending-label=|\sinside(?=[\s/>])/.test(tag)),
  ...tags(text, 'QuickActionSheet')
    .filter((tag) => /\s:busy=/.test(tag))
    .filter((tag) => !/\s:busy-label=/.test(tag)),
];

describe('a button that waits', () => {
  it('is found with its attributes', () => {
    expect(silent('<Button\n  :pending="a > b"\n  class="x"\n>')).toHaveLength(1);
    expect(silent('<Button :pending="a" :pending-label="t(\'b\')">')).toHaveLength(0);
    expect(silent('<Button :pending="a" inside>')).toHaveLength(0);
    expect(silent('<QuickActionSheet :busy="a" />')).toHaveLength(1);
    expect(
      templates.flatMap(({ text }) => tags(text, 'Button').filter((t) => /:pending=/.test(t)))
        .length,
    ).toBeGreaterThan(30);
  });

  it('says what it is doing, everywhere', () => {
    expect(templates.flatMap(({ file, text }) => silent(text).map((tag) => file + tag))).toEqual(
      [],
    );
  });

  it('is the common one: no screen turns a ring of its own', () => {
    expect(templates.filter(({ text }) => /animate-spin/.test(text)).map((t) => t.file)).toEqual(
      [],
    );
  });
});
