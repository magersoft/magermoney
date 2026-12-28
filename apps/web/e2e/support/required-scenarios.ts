/** TASK-128 adds its release journeys here as they are integrated. */
export const requiredScenarios =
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
        ['webkit', 'pwa-webkit.spec.ts', 'opens the built PWA, signs in and reads an Account'],
      ] as const);
