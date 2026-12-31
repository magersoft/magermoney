import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';
import { replayFile } from './sw/replay-file';
import baseline from './entry-modules.json';

export interface Chunk {
  type: 'chunk';
  isEntry: boolean;
  code: string;
  imports: string[];
  dynamicImports?: string[];
  facadeModuleId?: string | null;
  modules: Record<string, { renderedLength: number }>;
}

function group(id: string): string {
  const pkg = id.split('/node_modules/').at(-1);
  if (pkg && pkg !== id)
    return pkg
      .split('/')
      .slice(0, pkg.startsWith('@') ? 2 : 1)
      .join('/');
  const local = id.match(/\/(?:apps\/)?web\/src\/((?:modules|shared)\/[^/]+|[^/]+)/);
  return local?.[1] ?? id.match(/\/packages\/([^/]+)/)?.[1] ?? 'runtime';
}

type Bundle = Record<string, Chunk | { type: 'asset' }>;

function entryFiles(bundle: Bundle) {
  const files = new Set(
    Object.keys(bundle).filter((file) => {
      const part = bundle[file];
      return part?.type === 'chunk' && part.isEntry;
    }),
  );
  if (!files.size) throw new Error('No JavaScript entry');
  for (const file of files) {
    const part = bundle[file];
    if (part?.type !== 'chunk') throw new Error(`Missing chunk ${file}`);
    for (const dependency of part.imports) files.add(dependency);
  }
  return files;
}

/** Each response has its own gzip dictionary. Rollup lengths are for attribution only. */
export function checkEntry(
  bundle: Bundle,
  limit: number,
  previous: Record<string, number>,
  warn?: (message: string) => void,
) {
  const files = entryFiles(bundle);
  let bytes = 0;
  const sizes: Record<string, number> = {};
  for (const file of files) {
    const part = bundle[file];
    if (part?.type !== 'chunk') throw new Error(`Missing chunk ${file}`);
    bytes += gzipSync(part.code, { level: 9 }).length;
    for (const [id, { renderedLength }] of Object.entries(part.modules)) {
      const route = id.match(/\/modules\/(plan|savings)\/index\.ts$/)?.[1];
      if (route)
        throw new Error(
          `Keep ${route}/index out of the entry so the router handles a missing release (ADR 0021)`,
        );
      if (!renderedLength) continue;
      if (isBankPalette(id)) throw new Error('Keep bank colours out of the entry');
      const key = group(id);
      sizes[key] = (sizes[key] ?? 0) + renderedLength;
    }
  }
  if (sizes['modules/device-lock']) throw new Error('device-lock must load on demand (ADR 0024)');
  const summary = `Entry JS gzip -9: ${bytes} / ${limit} bytes (${[...files].join(', ')})`;
  if (bytes > limit) {
    const growth = Object.entries(sizes)
      .map(([name, size]) => ({ name, delta: size - (previous[name] ?? 0) }))
      .filter(({ delta }) => delta > 0)
      .sort((a, b) => b.delta - a.delta)
      .map(({ name, delta }) => `${name} +${delta}`);
    const message = [
      summary,
      'Growth vs entry-modules.json (Rollup renderedLength, before minification):',
      ...growth,
    ].join('\n');
    if (!warn) throw new Error(message);
    warn('WARNING: startup budget exceeded. ' + message);
  }
  return { bytes, summary, sizes };
}

interface ModuleEdges {
  importedIds: readonly string[];
  dynamicallyImportedIds: readonly string[];
}

/**
 * A parked write starts at registration, even in a window that never
 * opened its form. Follow modules first: the entry chunk also imports
 * unrelated screens. For a late file, check its whole emitted chunk graph.
 */
export function checkReplayFiles(
  bundle: Bundle,
  info: (id: string) => ModuleEdges | null | undefined,
) {
  const files = new Map<string, string>();
  const eager = entryFiles(bundle);
  for (const [file, part] of Object.entries(bundle)) {
    if (part.type !== 'chunk') continue;
    if (part.facadeModuleId) files.set(part.facadeModuleId, file);
    for (const id of Object.keys(part.modules)) files.set(id, file);
  }
  const modules = new Set<string>();
  for (const name of ['offline-writes', 'query']) {
    const root = [...files.keys()].find((id) => id.endsWith('/src/app/' + name + '.ts'));
    if (!root || !info(root)) throw new Error('Missing offline replay root: ' + name);
    modules.add(root);
  }
  const late = new Set<string>();
  for (const id of modules) {
    const edges = info(id);
    if (!edges) continue;
    // A barrel can re-export pages used elsewhere. Only an import()
    // can start a new request here, not a tree-shaken static edge.
    const source = files.get(id);
    if (source && !eager.has(source) && !late.has(source)) continue;
    for (const dep of edges.importedIds) modules.add(dep);
    if (!source) continue;
    for (const dep of edges.dynamicallyImportedIds) {
      const file = files.get(dep);
      if (!file) continue;
      if (!eager.has(file)) late.add(file);
      modules.add(dep);
    }
  }
  for (const file of late) {
    const part = bundle[file];
    if (part?.type !== 'chunk' || !replayFile('/' + file))
      throw new Error('Offline replay needs an unprotected script: ' + file);
    for (const dep of [...part.imports, ...(part.dynamicImports ?? [])])
      if (!eager.has(dep)) late.add(dep);
  }
  return [...late];
}

export const entryBudget = (deployment: boolean): Plugin => ({
  name: 'entry-budget',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    console.log(
      'Offline replay scripts:',
      checkReplayFiles(bundle, (id) => this.getModuleInfo(id)),
    );
  },
  writeBundle(_, bundle) {
    const report = checkEntry(bundle, 395_000, baseline, deployment ? console.warn : undefined);
    console.log(report.summary);
    if (process.env.ENTRY_REPORT) console.log(JSON.stringify(report.sizes));
  },
});

export function isBankPalette(id: string) {
  return (
    id.endsWith('/bank-colours.ts') ||
    id.endsWith('/bank-fills.ts') ||
    id.endsWith('/modules/accounts/domain/brand.ts') ||
    id.endsWith('/bank-brands.ts')
  );
}
