import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { testDeps } from './helpers/deps.js';

interface Schema {
  $ref?: string;
  default?: unknown;
  properties?: Record<string, Schema>;
}
type Body = { content?: Record<string, { schema: Schema }> };
interface Doc {
  paths: Record<string, { patch?: { requestBody?: Body } }>;
  components: { schemas: Record<string, Schema> };
}

/** Whatever schema a route takes, one of its own included: an edit is what was sent, and no more. */
describe('a PATCH', () => {
  it('has no field with a default, in any route', async () => {
    const doc = (await (await createApp(testDeps()).request('/openapi.json')).json()) as Doc;
    const bodies = Object.entries(doc.paths).flatMap(([path, { patch }]) => {
      const schema = patch?.requestBody?.content?.['application/json']?.schema;
      if (!schema) return [];
      const named = schema.$ref ? doc.components.schemas[schema.$ref.split('/').at(-1)!]! : schema;
      return [{ path, fields: named.properties ?? {} }];
    });
    expect(bodies.length).toBeGreaterThan(10);
    expect(bodies.filter(({ fields }) => Object.keys(fields).length === 0)).toEqual([]);
    expect(
      bodies.flatMap(({ path, fields }) =>
        Object.entries(fields)
          .filter(([, field]) => 'default' in field)
          .map(([name]) => `${path}: ${name}`),
      ),
    ).toEqual([]);
  });
});
