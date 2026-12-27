import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '../src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.(ts|vue)$/.test(f))
  .map((f) => ({ name: f, code: readFileSync(join(SRC, f), 'utf8') }));

/**
 * Three.js is 130 KB gzipped. One static import from anywhere outside the
 * engine folder puts all of it in the chunk that opens the app, and nothing
 * else in the test run would notice.
 */
describe('where Three.js may be imported', () => {
  it('is only the engine', () => {
    const importers = files
      .filter((f) => /from '(three|three\/[^']+)'/.test(f.code))
      .map((f) => f.name);

    expect(importers).toEqual(['shared/relief/engine/index.ts']);
  });

  it('and the engine is only ever fetched, never imported', () => {
    const offenders = files.filter(
      (f) =>
        !f.name.startsWith('shared/relief/engine/') &&
        /import (?!type)[^;]*from '[^']*(\.\/engine|relief\/engine)[^']*'/.test(f.code),
    );
    const fetchers = files.filter((f) => /import\('\.\/engine'\)/.test(f.code)).map((f) => f.name);

    expect(offenders.map((f) => f.name)).toEqual([]);
    expect(fetchers).toEqual(['shared/relief/loan.ts']);
  });
});
