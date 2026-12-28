// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { knownMessage, knownRoute, knownType } from '@magermoney/error-report';

const src = join(import.meta.dirname, '../src');
const sources = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.(ts|vue)$/.test(file))
  .map((file) => readFileSync(join(src, file), 'utf8'));

/** An error a report does not know is called `Error` there, which says less. */
it('the reports know every kind of error the app has', () => {
  const kinds = sources.flatMap((code) =>
    [...code.matchAll(/class (\w+) extends \w*(?:Error|Exception)\b/g)].map(([, name]) => name!),
  );
  expect(kinds.length).toBeGreaterThan(10);
  expect(kinds.filter((name) => !knownType(name))).toEqual([]);
});

it('the reports know every text the app gives an error it goes on after', () => {
  const texts = sources.flatMap((code) =>
    [...code.matchAll(/\bcaught\([^;]*?,\s*'([^']+)',?\s*\)/g)].map(([, text]) => text!),
  );
  expect(texts.length).toBeGreaterThan(7);
  expect(texts.filter((text) => !knownMessage(text))).toEqual([]);
});

it('the reports know the pattern of every screen', () => {
  const router = readFileSync(join(src, 'app/router.ts'), 'utf8');
  const patterns = [...router.matchAll(/path: '([^']+)'/g)].map(([, path]) => path!);
  expect(patterns.length).toBeGreaterThan(30);
  expect(patterns.filter((path) => !knownRoute(path))).toEqual([]);
});
