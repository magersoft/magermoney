import { defineConfig, devices } from '@playwright/test';
import { localEnvironment, previewDirectory } from './e2e/support/environment';
import { e2eProject } from './e2e/support/required-scenarios';

const forbidden = /^--(?:trace|reporter|add-reporter|debug|ui(?:-host|-port)?)(?:=|$)/;
const playwrightDebug = (process.env.DEBUG ?? '').split(/[,\s]+/).some((namespace) => {
  const prefix = namespace.split('*', 1)[0]!;
  return (
    namespace === 'pw' ||
    prefix.startsWith('pw:') ||
    (namespace.includes('*') && 'pw:'.startsWith(prefix))
  );
});

// This guard assumes the repository config and a trusted local Auth endpoint.
if (
  process.argv.some((argument) => forbidden.test(argument)) ||
  process.env.PWDEBUG ||
  playwrightDebug ||
  process.env.DEBUG_FILE !== undefined
) {
  throw new Error('E2E requires the configured private reporter with browser capture off');
}

const { web, api, auth } = localEnvironment();
const database = URL.parse(process.env.DATABASE_URL ?? '');
if (
  !database ||
  !['postgres:', 'postgresql:'].includes(database.protocol) ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname)
) {
  throw new Error('DATABASE_URL must point to local Postgres');
}
const url = new URL(web);
const update = process.env.E2E_PWA_UPDATE === '1';

// Suppress Playwright's automatic DOM snapshot on failure as well as traces.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

// Playwright is pinned to 1.64.1. Before 1.64 WebKit on Linux dies on an animation
// with `blur(0)` (playwright#42637, TASK-162). From 1.65.0 and still in 1.66.1 its
// clicks miss on a Mac whose display is asleep (playwright#44960).
const config = defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/support/setup.ts',
  reporter: './e2e/support/reporter.ts',
  preserveOutput: 'never',
  captureGitInfo: { commit: false, diff: false },
  retries: 0,
  use: { baseURL: web, trace: 'off', screenshot: 'off', video: 'off' },
  projects: [
    {
      name: 'chromium',
      testMatch: update ? '**/pwa-update.spec.ts' : ['**/*.spec.ts'],
      testIgnore: update
        ? []
        : ['**/pwa-webkit.spec.ts', '**/pwa-update.spec.ts', '**/error-reports.spec.ts'],
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 } },
    },
    ...(update
      ? []
      : [
          {
            name: 'webkit',
            // WebKit's date field takes no keys on Linux, so a date is never half written
            // there. Chromium runs these scenarios everywhere, WebKit on a Mac. A pinch
            // can be made only in Chromium, so what needs one never starts here.
            grepInvert: process.platform === 'linux' ? /@half-written-date|@pinch/ : /@pinch/,
            testMatch: [
              '**/no-error-reports.spec.ts',
              '**/distribution.spec.ts',
              '**/quick-spend.spec.ts',
              '**/home-spends.spec.ts',
              '**/form-action.spec.ts',
              '**/page-scale.spec.ts',
              '**/pwa-webkit.spec.ts',
              '**/pwa-slow-install.spec.ts',
              '**/startup-chunks.spec.ts',
              '**/storage-startup.spec.ts',
              '**/silent-start.spec.ts',
              '**/stale-tab.spec.ts',
              '**/amounts-hidden.spec.ts',
              '**/vessel-scene.spec.ts',
              '**/home-truth.spec.ts',
              '**/offline-midnight.spec.ts',
              '**/entity-forms.spec.ts',
              '**/new-record-currency.spec.ts',
              '**/currency-off-list.spec.ts',
              '**/repeated-writes.spec.ts',
              '**/long-writes.spec.ts',
              '**/waiting.spec.ts',
              '**/one-write.spec.ts',
              '**/late-edits.spec.ts',
              '**/late-balances.spec.ts',
              '**/deletions.spec.ts',
              '**/whole-answers.spec.ts',
              '**/suggested-and-written.spec.ts',
              '**/quick-forms.spec.ts',
              '**/keyboard-by-touch.spec.ts',
              '**/kinds-in-the-sheet.spec.ts',
              '**/old-balances.spec.ts',
              '**/small-sheets.spec.ts',
              '**/device-lock.spec.ts',
              '**/device-lock-return.spec.ts',
              '**/device-lock-controls.spec.ts',
              '**/device-lock-handoff.spec.ts',
              '**/accounts-panes.spec.ts',
              '**/goals.spec.ts',
              '**/results.spec.ts',
              '**/month-close.spec.ts',
              '**/budget-spends.spec.ts',
              '**/income-history.spec.ts',
              '**/plan.spec.ts',
              '**/phone-layout.spec.ts',
              '**/top-bar.spec.ts',
              '**/currencies.spec.ts',
              '**/first-run.spec.ts',
              '**/plan-without-dollar.spec.ts',
              '**/connection.spec.ts',
              '**/sign-in.spec.ts',
              '**/money-journey.spec.ts',
            ],
            use: { ...devices['Desktop Safari'], viewport: { width: 390, height: 844 } },
          },
        ]),
  ],
  webServer: [
    {
      command: 'bun src/index.ts',
      cwd: '../api',
      env: {
        PORT: new URL(api).port,
        DATABASE_URL: database.href,
        SUPABASE_URL: auth,
        // A passkey cannot belong to an IP address, so its scenario opens the PWA as localhost.
        CORS_ORIGINS: [web, web.replace('//127.0.0.1:', '//localhost:')].join(),
        LOG_LEVEL: 'silent',
      },
      port: Number(new URL(api).port),
      reuseExistingServer: false,
      stderr: 'ignore',
    },
    {
      command:
        'bunx vite preview --host "$E2E_PREVIEW_HOST" --port "$E2E_PREVIEW_PORT" --outDir "$E2E_PREVIEW_DIR" --strictPort',
      env: {
        E2E_PREVIEW_HOST: url.hostname.replace(/^\[|\]$/g, ''),
        E2E_PREVIEW_PORT: url.port,
        E2E_PREVIEW_DIR: previewDirectory(),
      },
      port: Number(url.port),
      reuseExistingServer: false,
      stderr: 'ignore',
    },
  ],
});

if (e2eProject) config.projects = config.projects!.filter(({ name }) => name === e2eProject);

// `test:e2e:errors`: the one spec for the build that has an address of the error service in it.
if (process.env.E2E_ERROR_REPORTS === '1')
  for (const project of config.projects!)
    Object.assign(project, { testMatch: '**/error-reports.spec.ts', testIgnore: [] });

export default config;
