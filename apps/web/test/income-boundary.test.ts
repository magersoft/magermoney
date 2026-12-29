import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../src');
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) =>
  /\.(ts|vue)$/.test(f),
);
it('every reader of receipts or sources chooses how it treats separate income (TASK-189)', () => {
  const readers = files.filter((f) =>
    /\buse(?:Inflows|IncomeSources)\s*\(/.test(readFileSync(join(root, f), 'utf8')),
  );
  const personal = [
    'dashboard/application/use-dashboard.ts',
    'income/application/use-expected-payout.ts',
    'income/application/use-unsaved-inflow.ts',
    'plan/application/use-plan-summary.ts',
    'snapshots/application/use-close-preview.ts',
    'snapshots/application/use-month-results.ts',
  ];
  const both = [
    'income/ui/IncomeSegment.vue',
    'savings/ui/YearIncome.vue',
    'savings/ui/ResultsSegment.vue',
  ];
  const records = [
    'dashboard/ui/DashboardPage.vue',
    'income/application/use-income-sources.ts',
    'income/application/use-inflows.ts',
    'income/ui/IncomeSourceFormPage.vue',
    'income/ui/IncomeSourcePage.vue',
    'income/ui/InflowSheet.vue',
    'onboarding/ui/IncomeStep.vue',
    'onboarding/ui/ReadyStep.vue',
    'unsaved/application/use-unsaved-rows.ts',
  ];
  expect(readers.sort()).toEqual(
    [...personal, ...both, ...records].map((f) => 'modules/' + f).sort(),
  );
});

it('Home passes only personal receipts to every pay check, including early payments', () => {
  const code = readFileSync(join(root, 'modules/dashboard/application/use-dashboard.ts'), 'utf8');
  expect(code).toContain('personalInflows(sources.sources.value, inflows.inflows.value)');
  expect(code).not.toMatch(/inflows:\s*inflows\.inflows\.value/);
});
