import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { knownType } from '@magermoney/error-report';

const repo = join(import.meta.dirname, '../../..');

/** An error a report does not know is called `Error` there, which says less. */
it('the reports know every kind of error the API has', () => {
  const kinds = ['apps/api/src', 'packages/domain/src'].flatMap((folder) =>
    readdirSync(join(repo, folder), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) => [
        ...readFileSync(join(repo, folder, file), 'utf8').matchAll(
          /class (\w+) extends \w*(?:Error|Exception)\b/g,
        ),
      ])
      .map(([, name]) => name!),
  );
  expect(kinds.length).toBeGreaterThan(8);
  expect(kinds.filter((name) => !knownType(name))).toEqual([]);
});
