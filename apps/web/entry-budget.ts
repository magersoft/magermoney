import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';
import baseline from './entry-modules.json';

export interface Chunk {
  type: 'chunk';
  isEntry: boolean;
  code: string;
  imports: string[];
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

/** Each response has its own gzip dictionary. Rollup lengths are for attribution only. */
export function checkEntry(
  bundle: Record<string, Chunk | { type: 'asset' }>,
  limit: number,
  previous: Record<string, number>,
  warn?: (message: string) => void,
) {
  const files = new Set(
    Object.keys(bundle).filter((file) => {
      const part = bundle[file];
      return part?.type === 'chunk' && part.isEntry;
    }),
  );
  if (!files.size) throw new Error('No JavaScript entry');
  let bytes = 0;
  const sizes: Record<string, number> = {};
  for (const file of files) {
    const part = bundle[file];
    if (part?.type !== 'chunk') throw new Error(`Missing chunk ${file}`);
    bytes += gzipSync(part.code, { level: 9 }).length;
    for (const dependency of part.imports) files.add(dependency);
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

export const entryBudget = (deployment: boolean): Plugin => ({
  name: 'entry-budget',
  apply: 'build',
  enforce: 'post',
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
