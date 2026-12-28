import { gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { checkEntry, type Chunk } from '../entry-budget';

const chunk = (name: string, imports: string[], isEntry = false): Chunk => ({
  type: 'chunk',
  isEntry,
  imports,
  code: name.repeat(200),
  modules: { [`/web/src/modules/${name}/index.ts`]: { renderedLength: 250 } },
});

it('charges static dependencies once even in a cycle, ignores lazy pages and names growth', () => {
  const bundle = {
    index: chunk('shell', ['a', 'b'], true),
    a: chunk('a', ['b']),
    b: chunk('b', ['a']),
    lazy: chunk('lazy', []),
  };
  const expected = [bundle.index, bundle.a, bundle.b].reduce(
    (size, part) => size + gzipSync(part.code, { level: 9 }).length,
    0,
  );
  expect(checkEntry(bundle, expected, {}).bytes).toBe(expected);
  expect(() => checkEntry(bundle, expected - 1, { 'modules/shell': 240 })).toThrow(
    /modules\/shell.*\+10\b/,
  );
});

it('refuses to pass an empty graph', () => {
  expect(() => checkEntry({}, 395000, {})).toThrow(/entry/i);
});

it('keeps the lock out even when small chunks are merged under budget', () => {
  expect(() => checkEntry({ main: chunk('device-lock', [], true) }, 395_000, {})).toThrow(
    /device-lock/,
  );
});
