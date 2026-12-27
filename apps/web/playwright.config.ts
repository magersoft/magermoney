import { defineConfig, devices } from '@playwright/test';
import { localEnvironment, previewDirectory } from './e2e/support/environment';

const { web } = localEnvironment();
const url = new URL(web);
const update = process.env.E2E_PWA_UPDATE === '1';

// Suppress Playwright's automatic DOM snapshot on failure as well as traces.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

export default defineConfig({
  testDir: 'e2e',
  reporter: './e2e/support/reporter.ts',
  preserveOutput: 'never',
  captureGitInfo: { commit: false, diff: false },
  retries: 0,
  use: { baseURL: web, trace: 'off', screenshot: 'off', video: 'off' },
  projects: [
    {
      name: 'chromium',
      testMatch: update ? '**/pwa-update.spec.ts' : ['**/*.spec.ts'],
      testIgnore: update ? [] : ['**/pwa-webkit.spec.ts', '**/pwa-update.spec.ts'],
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 } },
    },
    ...(update
      ? []
      : [
          {
            name: 'webkit',
            testMatch: '**/pwa-webkit.spec.ts',
            use: { ...devices['Desktop Safari'], viewport: { width: 390, height: 844 } },
          },
        ]),
  ],
  webServer: {
    command:
      'bunx vite preview --host "$E2E_PREVIEW_HOST" --port "$E2E_PREVIEW_PORT" --outDir "$E2E_PREVIEW_DIR" --strictPort',
    env: {
      E2E_PREVIEW_HOST: url.hostname,
      E2E_PREVIEW_PORT: url.port,
      E2E_PREVIEW_DIR: previewDirectory(),
    },
    url: web,
    reuseExistingServer: false,
    stderr: 'ignore',
  },
});
