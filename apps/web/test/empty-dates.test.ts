import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

/**
 * Safari draws an empty date as today's, so every date field gives the row the
 * words for «there is none», and one that may stay empty the name of the
 * button that empties it.
 */
const SRC = join(import.meta.dirname, '../src');
const fields = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.vue'))
  .flatMap((file) =>
    [
      ...readFileSync(join(SRC, file), 'utf8').matchAll(
        /<([A-Z]\w*|input)\b[^<]*?type="date[^<]*/g,
      ),
    ].map(([tag, name]) => ({ file, name, tag })),
  );

it('every date in the app is the shared field and has words for an empty one', () => {
  expect(fields.length).toBeGreaterThan(12);
  for (const { file, name, tag } of fields) {
    expect(name, file).toBe('InputRow');
    expect(tag, file).toContain(`:empty-text="t('form.dateEmpty')"`);
    expect(tag.includes(':clear-label'), `${file}: ${tag}`).toBe(tag.includes(':optional'));
  }
});
