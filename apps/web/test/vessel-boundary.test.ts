import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '../src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.(ts|vue)$/.test(f))
  .map((f) => ({ name: f, code: readFileSync(join(SRC, f), 'utf8') }));

/** Imports that bring code, and not only types. */
const imports = (code: string) =>
  [...code.matchAll(/^(?:import(?! type\b)|export)\b(?:[^;'"]*?\bfrom)?\s*['"]([^'"]+)['"]/gm)].map(
    (m) => m[1]!,
  );

/**
 * Home is the first screen, so whatever it imports is what the app starts with.
 * The scene is an ornament over a drawing that is already there: it comes later
 * or not at all, and nothing else in the test run would notice if it did not.
 */
describe('where the scene of the vessel may be imported', () => {
  const home = files.filter((f) => f.name.startsWith('modules/dashboard/'));
  const inside = 'modules/dashboard/scene/';

  it('is fetched by the one who lends it, and imported by nobody', () => {
    /* `shared/scene` is another folder: what every scene shares, light enough for the start. */
    const offenders = files.filter(
      (f) =>
        !f.name.startsWith(inside) &&
        imports(f.code).some((from) => /(^\.\.?\/|dashboard\/)scene(\/|$)/.test(from)),
    );
    const fetchers = files
      .filter((f) => /import\(\s*'[^']*\/scene(\/[^']*)?'\s*\)/.test(f.code))
      .map((f) => f.name);

    expect(home.length).toBeGreaterThan(10);
    expect(offenders.map((f) => f.name)).toEqual([]);
    expect(fetchers).toEqual(['modules/dashboard/ui/vessel-loan.ts']);
  });

  it('keeps its springs and colours out of the start as well', () => {
    const users = files
      .filter((f) => imports(f.code).some((from) => /shared\/scene\/(spring|colour)$/.test(from)))
      .map((f) => f.name);

    expect(users.sort()).toEqual([
      'modules/dashboard/scene/index.ts',
      'modules/dashboard/scene/water.ts',
      'shared/relief/engine/index.ts',
      'shared/relief/engine/shade.ts',
    ]);
  });
});
