// @vitest-environment node
import type { TestCase, TestResult } from '@playwright/test/reporter';
import { afterEach, expect, it, vi } from 'vitest';
import { FIGURE_FAULT, faultLine, figureFaults } from '../e2e/support/figure-faults';
import LocalReporter from '../e2e/support/reporter';

afterEach(() => void vi.restoreAllMocks());

it('says which sum is bad and what is wrong with it', () => {
  const [told] = figureFaults('320 light 100% own', [
    { sum: '+€14\u00a0856\u00a0574,68', fault: 'outside', px: 6.03 },
  ]);
  expect(told).toEqual({
    type: FIGURE_FAULT,
    description: '320 light 100% own: +€14 856 574,68 outside, 6px',
  });
  expect(faultLine(told!.description)).toBe(told!.description);
});

it('names what is not a sum by the place it stands in', () => {
  const [told] = figureFaults('1280 dark 200% together', [{ sum: null, fault: 'cut', px: 12 }]);
  expect(told!.description).toBe('1280 dark 200% together: no sum cut, 12px');
  expect(faultLine(told!.description)).toBe(told!.description);
});

it('keeps every other text of the page to itself', () => {
  const private_ = [
    'Mortgage 14 856,68',
    'name@example.com',
    '320 light 100% own: Mortgage outside, 6px',
    '320 light 100% own: +€14 856 574,68 outside, 6px and Mortgage',
    '320 light 100% own: +€14 856 574,68 outside, 6px\nMortgage',
    undefined,
  ];
  for (const description of private_) expect(faultLine(description)).toBeNull();
  const [told] = figureFaults('320 light 100% own', [{ sum: 'Mortgage', fault: 'cut', px: 1 }]);
  expect(told!.description).toBe('320 light 100% own: unknown text cut, 1px');
});

it('prints the faults of a failed test under its failure', () => {
  const said: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => void said.push(line));
  const annotations = [
    ...figureFaults('320 light 100% own', [{ sum: '€1,00', fault: 'in two', px: 14 }]),
    { type: FIGURE_FAULT, description: 'Mortgage' },
  ];
  new LocalReporter().onTestEnd(
    {
      parent: { project: () => ({ name: 'chromium' }) },
      location: { file: 'plan.spec.ts', line: 1 },
      title: 'private',
      expectedStatus: 'passed',
    } as unknown as TestCase,
    {
      status: 'failed',
      retry: 0,
      startTime: new Date(0),
      steps: [],
      errors: [{ message: 'expect(received).toEqual(expected)' }],
      annotations,
    } as unknown as TestResult,
  );
  expect(said).toContain('  figure: 320 light 100% own: €1,00 in two, 14px');
  expect(said.join()).not.toContain('Mortgage');
});
