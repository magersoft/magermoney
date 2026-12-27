---
id: TASK-114
title: Изолированные e2e для собранной PWA
status: Done
assignee: []
created_date: '2026-12-27T12:28:25Z'
updated_date: '2026-12-27T13:36:41Z'
labels:
  - phase-6
  - before-design
milestone: m-2
dependencies: []
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 112000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Два сценария подставляют готовую сессию. Общая тестовая среда требует строгой изоляции пользователей, серверов и артефактов.

Спецификация §6. Можно до редизайна. Одна ветка task-114.

Общие файлы и возможные конфликты — apps/web/{playwright.config.ts,e2e/**,package.json}, .github/workflows/ci.yml, bun.lock.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [x] #1 Удаление по поиску общего префикса исключено. Каждый запуск использует собственные идентификаторы и finally. При ошибке чужая контрольная запись остаётся.
- [x] #2 На собранной PWA запускаются основной Chromium на ширине телефона и один сценарий WebKit из TASK-128. Проверяются явный URL, фактический адрес API и тестовый Auth. Неизвестная среда отклоняется до записи.
- [x] #3 Есть общие фикстуры для локального callback по ссылке, двух вкладок и офлайна. Секреты и значения не попадают в вывод и вложения даже при падении. Существующие smoke и Month close проходят.

<!-- AC:END -->

## Implementation Notes

- `playwright.config.ts` serves builds on the explicit `E2E_BASE_URL` using Vite Preview. Set `E2E_API_URL`, `E2E_SUPABASE_URL`, `E2E_SUPABASE_ANON_KEY` and `E2E_SUPABASE_SERVICE_ROLE_KEY` for the local stack. Build with the matching `VITE_API_URL`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. The branch uses ports 5197 and 3197. Export the local `DATABASE_URL` as well. Playwright starts and stops both servers.
- Import `test` from `e2e/fixtures/local` to use the owned user, link callback, shared browser context for a second tab and temporary offline state. Pass a verify link obtained from the test inbox to `followMagicLink` in the same context that requested it.
- TASK-106 can set `E2E_PWA_UPDATE=1` to run `pwa-update.spec.ts` in Chromium. Copy its first build to `apps/web/.turbo/task-106/live` and build its replacement in `apps/web/dist`. The same config serves the disposable first build while the test swaps it. Import the shared fixture in that spec when integrating it.
- TASK-128 extends `e2e/pwa-webkit.spec.ts` with masking after offline restart and PIN unlock and registers the release pairs in `e2e/support/required-scenarios.ts`.

## Verification

- **#1.** A temporary Chromium probe failed after completing the link callback and opening an Account. The admin lookup by UUID found the independent two-hour-old control user with the same prefix. The failed test's user returned 404. The verifier then removed its control user by UUID.
- **#2.** `bun run --filter @magermoney/web build` produced the PWA and its service worker. `bun run --filter @magermoney/web test:e2e` passed two Chromium tests at 390 × 844 and one WebKit test. WebKit verified the visible Account, a successful browser request to the configured Accounts API and service-worker control. An external `E2E_API_URL` exited with code 1 before loading fixtures.
- **#3.** The temporary Chromium probe also verified the real PKCE callback through the local mailbox, signed-in state in the second tab and restoration after offline mode. It then forced a matcher failure. A scanner found all three classes in each positive control (stdout, compressed trace and attachment). It found zero tokens, email addresses or amounts in the failed test's output and results directory. The directory contained only Playwright's last-run metadata. Smoke and Month close passed in the normal Chromium run.
- `bun run lint`, `bun run lint:boundaries-check`, `bun run typecheck` and `bun run --filter @magermoney/web test` passed. The web tests ran 1,184 cases across 136 files.
- Parsed the workflow, checked its shell step with `bash -n` and ran that step's build and test commands on the existing local stack. The GitHub Actions job, Ubuntu browser setup and fresh Supabase startup in that job remain unverified. The TASK-106 update scenarios remain on their own branch and were not part of this run.

## Independent review follow-up

Reproduced on `71b5e6d` and merged local main at `13fc280` into the task branch.

- A skipped test, a test passing only with `--retries=1` and an all-passing filtered selection each returned 0 before the fix. Each returned 1 after the fix. The reporter now requires the configured project and scenario pairs to pass on their first attempt.
- A stand-in API answering `/health` on port 3197 previously allowed user creation. It now makes Playwright exit 1 before the test writes its UUID marker, and the stand-in remains running. Playwright passes the fixture's Auth URL directly to the owned API. The unauthenticated health and Auth settings requests cannot independently prove which issuer the API accepts. The built-PWA tests exercise that connection with real local sessions.
- Killing the test worker previously left the user with no recovery record. After SIGKILL and after an injected deletion failure, the tracked user and private UUID record remained. The next invocation removed both. Records for a live worker and a different Auth URL were left alone. There is still a window between server-side creation and publication of the UUID record.
- The baseline override generated an HTML report. `--trace=on`, `--reporter=html` and `--add-reporter=html` each exited 1 before tests under the fixed config. Injected video and screenshot options exited before creating a user. A failing matcher printed the assertion's file and line without its value or a capture.
- The CI e2e step delegates startup to Playwright and no longer writes a launcher file. The extracted step passed `bash -n`. The GitHub Actions job, Ubuntu browser installation and fresh Supabase startup remain unverified.

The extracted CI step ran locally with the existing Supabase stack at `7c75302`. A single build and full Playwright run passed both Chromium scenarios and the WebKit scenario. Both Playwright-owned ports were released. `bun run lint`, `bun run lint:boundaries-check` and `bun run typecheck` passed. `bun run --filter @magermoney/api test` passed 438 tests and `bun run --filter @magermoney/web test` passed 1,233.

## Final verification

- `899888f` blocks Playwright debugging through `DEBUG` and any `DEBUG_FILE` before browser startup. Six diagnostic overrides returned 1 and the protocol file stayed empty. This assumes the repository Playwright config and a trusted local Auth endpoint.
- API startup rejected three invalid `PORT` values with the validation message. Unit tests cover unset and blank values, valid endpoints of the range and invalid numeric syntax.
- On local main `6168b65` with TASK-109 and TASK-131, the build and one full e2e run at `4b81c17` passed. Chromium smoke checked the Russian currency suffixes and Month close checked localized month labels and decimal totals. WebKit verified sign-in and an Account read. Lint, boundaries, typecheck, 451 API tests and 1,320 web tests passed.

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->

Playwright owns both local server processes, requires the complete first-attempt matrix and recovers only recorded test UUIDs for the local Auth stack. The private reporter emits failure coordinates while debug and capture overrides are rejected. The full Chromium and WebKit matrix passed after integration with local main. GitHub Actions was not run.

<!-- SECTION:FINAL_SUMMARY:END -->
