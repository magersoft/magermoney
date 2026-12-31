import { join, relative } from 'node:path';
import type {
  FullResult,
  Reporter,
  TestCase,
  TestResult,
  TestStep,
} from '@playwright/test/reporter';
import { BROWSER_DEATH } from './browser-death';
import { CLOSED_SCREEN } from './closed-screen';
import { failureSummary } from './failure';
import { FIGURE_FAULT, faultLine } from './figure-faults';
import { requiredScenarios } from './required-scenarios';
import { stepTimes } from './step-times';
import { STRANDED_INSTALL } from './worker-proxy';

const e2eDir = join(import.meta.dirname, '..');

function failedStep(steps: TestStep[]): TestStep | undefined {
  for (const step of steps) {
    if (!step.error) continue;
    const nested = failedStep(step.steps);
    if (nested) return nested;
    if (step.location) return step;
  }
}

/** Print only metadata. Errors, worker output and attachments can contain private values. */
export default class LocalReporter implements Reporter {
  private passed = new Set<string>();
  private invalid = false;

  printsToStdio() {
    return true;
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const project = test.parent.project()?.name;
    const step = failedStep(result.steps);
    const location = step?.location ?? result.errors[0]?.location ?? test.location;
    console.log(
      `${result.status} [${project}] ${relative(process.cwd(), location.file)}:${location.line}`,
    );

    // Said of a test that passed too: it only got by without the page.
    for (const { type, description } of result.annotations) {
      if (type === BROWSER_DEATH) console.log(`  browser process died: ${description}`);
      if (type === STRANDED_INSTALL)
        console.log(`  install left to the next launch: ${description}`);
    }

    if (result.status !== 'passed' || result.retry !== 0 || test.expectedStatus !== 'passed') {
      this.invalid = true;
      const message = step?.error?.message ?? result.errors[0]?.message;
      console.log(
        '  failure: ' + (result.status === 'timedOut' ? 'timeout' : failureSummary(message)),
      );
      for (const line of stepTimes(result.startTime, result.steps)) console.log(line);
      for (const { type, description } of result.annotations) {
        if (type === CLOSED_SCREEN) console.log(`  closed screen: ${description}`);
        if (type === FIGURE_FAULT && faultLine(description))
          console.log(`  figure: ${description}`);
        if (
          type === 'balance-replay' &&
          description &&
          /^(entry|module|remaining), POSTs \d{1,5}, keys \d{1,5}, bodies \d{1,5}$/.test(
            description,
          )
        )
          console.log(`  balance replay: ${description}`);
      }
      return;
    }
    this.passed.add(JSON.stringify([project, relative(e2eDir, test.location.file), test.title]));
  }

  onError(error: { message?: string }) {
    console.error(
      error.message?.includes('is already used, make sure that nothing is running')
        ? 'Local E2E port is already in use'
        : 'E2E runner error',
    );
  }

  async onEnd(result: FullResult): Promise<{ status: FullResult['status'] }> {
    for (const scenario of requiredScenarios) {
      if (this.passed.has(JSON.stringify(scenario))) continue;
      console.error(
        `Required scenario did not pass on the first attempt [${scenario[0]}] ${scenario[1]}`,
      );
      this.invalid = true;
    }
    const status = result.status === 'passed' && this.invalid ? 'failed' : result.status;
    console.log(`E2E run: ${status}`);
    return { status };
  }
}
