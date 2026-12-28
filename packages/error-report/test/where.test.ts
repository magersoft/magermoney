import { expect, it } from 'vitest';
import { buildValues, placesIn, sourceOf } from '../scripts/places.js';

const SHA = '9640ed9914b9c4f3b4b9c1a2d3e4f5a6b7c8d9e0';

it('reads the event as the service gives it, the innermost place first', () => {
  const event = {
    release: SHA,
    environment: 'production',
    exception: {
      values: [
        {
          stacktrace: {
            frames: [
              { filename: 'app:///assets/index-CYbVzgVX.js', lineno: 63, colno: 46850 },
              { filename: 'app:///assets/SavingsPage--YeQw9Ai.js' },
              { filename: 'app:///index.mjs', lineno: 7, colno: 9 },
            ],
          },
        },
      ],
    },
  };
  expect(placesIn(JSON.stringify(event))).toEqual({
    release: SHA,
    environment: 'production',
    places: [
      { file: 'index.mjs', line: 7, column: 9 },
      { file: 'assets/SavingsPage--YeQw9Ai.js' },
      { file: 'assets/index-CYbVzgVX.js', line: 63, column: 46850 },
    ],
  });
});

it('reads a stack copied from the page of the service as well', () => {
  const text = `RangeError
    at ?(app:///assets/index-CYbVzgVX.js:63:46850)
    at ?(index.mjs:1027:33)`;
  expect(placesIn(text)).toEqual({
    places: [
      { file: 'assets/index-CYbVzgVX.js', line: 63, column: 46850 },
      { file: 'index.mjs', line: 1027, column: 33 },
    ],
  });
});

it('finds no place where there is none', () => {
  expect(placesIn('nothing of the kind').places).toEqual([]);
  expect(placesIn('{"exception":{"values":[{}]}}').places).toEqual([]);
});

it('takes from the file of the deployment what the web build reads, and no secret', () => {
  const file = `VITE_API_URL="https://api.example.org"
DATABASE_URL=postgresql://zoya:tajny@db/ledger
CRON_SECRET=tajny
NOT_VITE_=tajny
VITE_SUPABASE_ANON_KEY=public`;
  expect(buildValues(file)).toEqual({
    VITE_API_URL: 'https://api.example.org',
    VITE_SUPABASE_ANON_KEY: 'public',
  });
});

it('names the source with its line, and shows the line', () => {
  // `boom()` of the third line of the source stands at the first line, column 11 of the bundle.
  const map = {
    version: 3,
    file: 'index.mjs',
    sources: ['../../../../src/app.ts'],
    sourcesContent: ['const a = 1;\n\n  boom();\n'],
    names: [],
    mappings: 'AAAA,UAEE',
  };
  const root = '/tmp/copy';
  const at = `${root}/apps/api/.vercel/output/functions/api.func/index.mjs`;
  expect(sourceOf(map, at, root, { file: 'index.mjs', line: 1, column: 11 })).toEqual({
    file: 'apps/api/src/app.ts',
    line: 3,
    column: 3,
    code: 'boom();',
  });
  expect(sourceOf({ ...map, mappings: '' }, at, root, { file: 'index.mjs' })).toBeUndefined();
});
