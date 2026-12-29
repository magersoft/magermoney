import { join } from 'node:path';
import type { FullResult, TestCase, TestResult } from '@playwright/test/reporter';
import { afterEach, expect, it, vi } from 'vitest';
import { requiredScenarios } from '../e2e/support/required-scenarios';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

async function report(project: string | undefined, passed: (typeof requiredScenarios)[number][]) {
  vi.stubEnv('E2E_PROJECT', project);
  vi.resetModules();
  const { default: Reporter } = await import('../e2e/support/reporter');
  const reporter = new Reporter();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  for (const [name, file, title] of passed) {
    reporter.onTestEnd(
      {
        parent: { project: () => ({ name }) },
        location: { file: join(import.meta.dirname, '../e2e', file), line: 1, column: 1 },
        expectedStatus: 'passed',
        title,
      } as unknown as TestCase,
      {
        status: 'passed',
        annotations: [],
        steps: [],
        errors: [],
        retry: 0,
      } as unknown as TestResult,
    );
  }
  return (await reporter.onEnd({ status: 'passed' } as FullResult)).status;
}

for (const project of ['chromium', 'webkit']) {
  it(`requires every ${project} journey even when the missing one was never collected`, async () => {
    const own = requiredScenarios.filter(([name]) => name === project);
    expect(own.length).toBeGreaterThan(0);
    expect(await report(project, own)).toBe('passed');
    expect(await report(project, own.slice(1))).toBe('failed');
    expect(await report(undefined, own)).toBe('failed');
  });
}

it('rejects a misspelled project instead of dropping all requirements', async () => {
  await expect(report('chromuim', [])).rejects.toThrow('E2E_PROJECT');
});
