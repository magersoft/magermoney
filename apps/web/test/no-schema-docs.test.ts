// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { withoutDescriptions } from '../no-schema-docs';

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

  it('stop the build when zod has changed under them', () => {
    expect(() => withoutDescriptions(code.replaceAll('processJSONSchema', 'toJSON'))).toThrow(
      /no-schema-docs/,
    );
  });
});
