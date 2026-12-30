import * as contracts from '@magermoney/contracts';
import { describe, expect, it } from 'vitest';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { partsSince } from '../src/shared/api/edit-conflict.js';
import { recordRows } from '../src/shared/forms/changed-fields.js';

/**
 * A refused deletion asks about every field that is another one now. So a field of a
 * record needs a word a person can read, or its place in `NOT_ENTERED`: a new one
 * without either was asked about as «form.changed.field.firstBalance: [object Object]».
 */

/** What is only ever edited, by the fields the person sends, and never deleted. */
const NEVER_DELETED = ['ProfileDtoSchema', 'SnapshotDtoSchema'];

const records = Object.entries(contracts).flatMap(([name, schema]) => {
  const shape =
    name.endsWith('DtoSchema') && typeof schema === 'object' && 'shape' in schema
      ? (schema.shape as Record<string, unknown>)
      : {};
  return 'version' in shape && !NEVER_DELETED.includes(name)
    ? [{ name: name.replace('DtoSchema', ''), fields: Object.keys(shape) }]
    : [];
});

const said = (words: object, key: string): unknown =>
  key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown>)?.[part], words);

/** The label the question would show beside a field that has changed, if it asks about it. */
function labelOf(field: string): string | undefined {
  const parts = partsSince(
    { record: 'records/1', known: [], seen: { [field]: null }, answered: [] } as never,
    { [field]: 'other' },
  );
  if (!parts.includes(field)) return undefined;
  const changed = { now: { [field]: null }, mine: {}, fields: [field] };
  const [row] = recordRows({ [field]: null }, [], changed, { t: (key) => key, locale: 'en' });
  return row!.label;
}

it('knows the records that can be deleted', () => {
  expect(records.map(({ name }) => name).sort()).toEqual([
    'Account',
    'Asset',
    'BalanceEntry',
    'Budget',
    'Expense',
    'ExpenseCategory',
    'Goal',
    'IncomeSource',
    'Inflow',
    'Rate',
    'Spend',
    'Transfer',
    'Valuation',
  ]);
});

describe.each(records)('$name', ({ fields }) => {
  it.each(fields)('%s has a word, or nobody is asked about it', (field) => {
    const label = labelOf(field);
    if (label === undefined) return;
    expect(said(ru, label), `ru: ${label}`).toBeTypeOf('string');
    expect(said(en, label), `en: ${label}`).toBeTypeOf('string');
  });
});

/** The other way round: what the person does enter is never passed over in silence. */
it.each(['name', 'balance', 'amount', 'currency', 'value', 'note', 'archivedAt', 'goalId'])(
  'asks about %s',
  (field) => expect(labelOf(field)).toBeDefined(),
);
