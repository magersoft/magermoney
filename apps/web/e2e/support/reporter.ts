import { relative } from 'node:path';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

/** Print only metadata. Errors, worker output and attachments can contain private values. */
export default class LocalReporter implements Reporter {
  printsToStdio() {
    return true;
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const location = result.errors[0]?.location ?? test.location;
    console.log(
      `${result.status} [${test.parent.project()?.name}] ${relative(process.cwd(), location.file)}:${location.line}`,
    );
  }

  onError() {
    console.error('E2E runner error');
  }

  onEnd(result: FullResult) {
    console.log(`E2E run: ${result.status}`);
  }
}
