const ofTheBuild =
  process.env.E2E_PWA_UPDATE === '1'
    ? ([
        [
          'chromium',
          'pwa-update.spec.ts',
          'only the confirming window updates and only after the POST',
        ],
        [
          'chromium',
          'pwa-update.spec.ts',
          'a new worker waits for the open draft and the single replay of a parked balance',
        ],
        [
          'chromium',
          'pwa-update.spec.ts',
          'a write refused after its window and its release are gone shows what the server has',
        ],
        ...(process.env.E2E_LEGACY_API_CACHE === '1'
          ? [
              [
                'chromium',
                'pwa-update.spec.ts',
                'a new document refuses the legacy controller even when deletion fails',
              ],
            ]
          : []),
      ] as const)
    : ([
        [
          'chromium',
          'private-cache.spec.ts',
          'a late response cannot follow the previous owner into an offline restart',
        ],
        ['chromium', 'smoke.spec.ts', 'sign in, see home, switch currency'],
        ['chromium', 'month-close.spec.ts', 'closes last month and sees it in Итоги and on Home'],
        [
          'chromium',
          'sign-in.spec.ts',
          'a letter leads back to the screen that was asked for, and a wrong or spent link leads nowhere',
        ],
        [
          'chromium',
          'money-journey.spec.ts',
          'a journal kept by hand adds up in any currency, and what lies under a newer entry stays as it is',
        ],
        [
          'chromium',
          'money-journey.spec.ts',
          'the plan, a goal, an asset and a closed month come to the figures worked out by hand',
        ],
        [
          'chromium',
          'stale-tab.spec.ts',
          'two open windows send what each wrote without a network, each write once',
        ],
        [
          'chromium',
          'device-lock.spec.ts',
          'the clock closes it on the very minute, and a tab that slept through a lock wakes up closed',
        ],
        [
          'webkit',
          'device-lock.spec.ts',
          'with the server gone and the browser started anew, the PIN opens the app with its amounts still hidden',
        ],
        ['webkit', 'pwa-webkit.spec.ts', 'opens the built PWA, signs in and reads an Account'],
      ] as const);

const ofErrorReports = ['chromium', 'webkit'].flatMap((project) =>
  [
    'a failure among a person’s money says where in the code it was and nothing of the money',
    'without a connection a failure is neither sent nor kept for later',
    'the closed screen tells of itself and of nothing under it',
  ].map((title) => [project, 'error-reports.spec.ts', title] as const),
);

/** The journeys a release does not go out without: a run that skipped one has failed. */
export const requiredScenarios =
  process.env.E2E_ERROR_REPORTS === '1' ? ofErrorReports : ofTheBuild;
