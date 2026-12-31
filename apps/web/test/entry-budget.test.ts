// @vitest-environment node
import viteConfig from '../vite.config';
import { gzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { checkEntry, checkReplayFiles, type Chunk } from '../entry-budget';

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

it('installs the budget on the real production build and warns only on Vercel', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'test');
    vi.stubEnv('VERCEL_ENV', undefined);
    vi.stubEnv('REQUIRE_COMMIT_SHA', undefined);
    const check = (vercel: string) => {
      vi.stubEnv('VERCEL', vercel);
      const { plugins } = viteConfig({ command: 'build', mode: 'production' });
      const plugin = plugins?.find((p) => p && 'name' in p && p.name === 'entry-budget');
      if (!plugin || !('writeBundle' in plugin) || typeof plugin.writeBundle !== 'function')
        throw new Error('Missing budget');
      const main = chunk('growth', [], true);
      main.code = Array.from({ length: 240000 }, (_, i) => String(i)).join(' ');
      (plugin.writeBundle as unknown as (o: object, b: object) => void)({}, { main });
    };
    expect(() => check('')).toThrow(/modules\/growth/);
    check('1');
    vi.stubEnv('REQUIRE_COMMIT_SHA', '1');
    check('');
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/395000[\s\S]*modules\/growth/));
  } finally {
    vi.unstubAllEnvs();
    warn.mockRestore();
  }
});

it.each(['plan', 'savings'])(
  'keeps the %s route import visible to the router across releases',
  (name) => {
    const part = chunk(name, [], true);
    expect(() => checkEntry({ main: part }, 395_000, {})).toThrow(`${name}/index`);
  },
);

it.each([
  '/web/src/modules/accounts/domain/bank-colours.ts',
  '/web/src/modules/accounts/domain/brand.ts',
  '/packages/ui/src/components/account-card/bank-brands.ts',
  '/packages/ui/src/components/account-card/bank-fills.ts',
])('keeps %s off the static path', (id) => {
  const main = chunk('shell', [], true);
  main.modules[id] = { renderedLength: 10 };
  expect(() => checkEntry({ main }, 395000, {})).toThrow(/bank colours/);
});

it('requires a retained URL for every late file a queued write can reach', () => {
  const root = '/web/src/app/offline-writes.ts';
  const query = '/web/src/app/query.ts';
  const turns = '/web/src/shared/api/queue-turns.ts';
  const sender = '/web/src/modules/accounts/offline.ts';
  const rules = '/web/src/shared/api/edit-conflict.ts';
  const more = '/web/src/shared/api/more.ts';
  const graph = new Map([
    [query, { importedIds: [turns], dynamicallyImportedIds: [] as string[] }],
    [turns, { importedIds: [], dynamicallyImportedIds: [] as string[] }],
    [root, { importedIds: [sender, '/another-page'], dynamicallyImportedIds: [] }],
    ['/another-page', { importedIds: [], dynamicallyImportedIds: [more] }],
    [sender, { importedIds: [], dynamicallyImportedIds: [rules] }],
    [rules, { importedIds: [root], dynamicallyImportedIds: [] as string[] }],
    [more, { importedIds: [], dynamicallyImportedIds: [] }],
  ]);
  const part = (ids: string[], isEntry = false) => ({
    ...chunk('mock', [], isEntry),
    modules: Object.fromEntries(ids.map((id) => [id, { renderedLength: 10 }])),
  });
  const bundle = {
    'assets/index-demo.js': part([root, query, turns, sender], true),
    'assets/edit-conflict-demo.js': part([rules]),
    'assets/more-demo.js': part([more]),
    'assets/unrelated.js': part(['/another-page']),
  };
  const check = () => checkReplayFiles(bundle, (id) => graph.get(id));
  expect(check()).toEqual(['assets/edit-conflict-demo.js']);
  for (const id of [query, turns]) {
    graph.get(id)!.dynamicallyImportedIds.push(more);
    expect(check).toThrow(/more-demo/);
    graph.get(id)!.dynamicallyImportedIds.pop();
  }
  graph.get(rules)!.dynamicallyImportedIds.push(more);
  expect(check).toThrow(/more-demo/);
  graph.get(rules)!.dynamicallyImportedIds.pop();
  bundle['assets/edit-conflict-demo.js'].imports.push('assets/more-demo.js');
  expect(check).toThrow(/more-demo/);
  bundle['assets/index-demo.js'].imports.push('assets/more-demo.js');
  expect(check()).toEqual(['assets/edit-conflict-demo.js']);
});
