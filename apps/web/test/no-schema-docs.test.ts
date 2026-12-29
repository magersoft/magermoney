// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { noSchemaDocs, withoutDescriptions } from '../no-schema-docs';

const contracts = createRequire(
  fileURLToPath(new URL('../../../packages/contracts/', import.meta.url)),
);
const path = contracts.resolve('zod').replace(/index\.\w+$/, 'v4/classic/schemas.js');
const code = readFileSync(path, 'utf8');

describe('the schemas in the web build', () => {
  it('lose what describes them, and nothing of what checks', () => {
    const cut = withoutDescriptions(code);
    const lines = cut.split('\n');
    expect(cut).not.toContain('processJSONSchema');
    expect(cut).not.toContain('to-json-schema');
    const changed = code.split('\n').filter((line, i) => line !== lines[i]);
    expect(changed.length).toBeGreaterThan(20);
    for (const line of changed) expect(line).toMatch(/processJSONSchema = |to-json-schema\.js/);
    expect(lines).toHaveLength(code.split('\n').length);
  });

  const line = /^ *inst\._zod\.processJSONSchema = .*objectProcessor.*;\n/m;
  it.each<[string, (code: string) => string]>([
    ['keeps another statement on the line', (c) => c.replace(/(objectProcessor.*;)\n\s*/, '$1 ')],
    ['has another statement before it', (c) => c.replace(/\n\s*(inst.*objectProcessor)/, ' $1')],
    ['is written over two lines', (c) => c.replace(/(=>) (processors\.objectProcessor)/, '$1\n$2')],
    ['is one more', (c) => c.replace(line, '$&$&')],
    ['is one less', (c) => c.replace(line, '')],
    ['is named otherwise', (c) => c.replaceAll('processJSONSchema', 'toJSON')],
    ['is made elsewhere', (c) => c.replace('../core/to-json-schema.js', '../core/json.js')],
    ['is imported with more', (c) => c.replace(/(to-json-schema\.js";)\n/, '$1 ')],
  ])('stop the build when what describes them %s', (_, changed) => {
    expect(changed(code)).not.toBe(code);
    expect(() => withoutDescriptions(changed(code))).toThrow(/no-schema-docs/);
  });

  it('stop the build when their file was never met', () => {
    const { buildEnd } = noSchemaDocs() as { buildEnd: (error?: Error) => void };
    expect(() => buildEnd()).toThrow(/no-schema-docs/);
    /* What broke the build is told, and not this. */
    expect(() => buildEnd(new Error('other'))).not.toThrow();
  });
});
