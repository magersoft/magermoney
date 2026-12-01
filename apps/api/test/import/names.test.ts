import { describe, expect, it } from 'vitest';
import { ByName, nameKey } from '../../scripts/import/names.js';

describe('nameKey', () => {
  it('ignores case and runs of whitespace, Cyrillic included', () => {
    expect(nameKey('  Acme \t SALARY ')).toBe(nameKey('acme salary'));
    expect(nameKey('ПРОЧЕЕ')).toBe(nameKey('Прочее'));
    expect(nameKey('Acme Salary')).not.toBe(nameKey('Acme Salary 2'));
  });
});

describe('ByName', () => {
  const rows = [
    { name: 'Acme Salary', id: 1 },
    { name: 'Side Gig', id: 2 },
    { name: 'ACME  SALARY', id: 3 },
  ];
  it('finds every row whose name means the asked one', () => {
    const index = new ByName(rows);
    expect(index.all('acme salary').map((r) => r.id)).toEqual([1, 3]);
    expect(index.all('SIDE GIG').map((r) => r.id)).toEqual([2]);
    expect(index.all('Refund')).toEqual([]);
  });
  it('finds a row added later', () => {
    const index = new ByName(rows.slice(1, 2));
    index.add({ name: 'Refund', id: 4 });
    expect(index.all('refund').map((r) => r.id)).toEqual([4]);
  });
});
