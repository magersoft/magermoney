---
id: TASK-114
title: Изолированные e2e для собранной PWA
status: In Progress
assignee: []
created_date: '2026-12-27T12:28:25Z'
updated_date: '2026-12-27T12:34:59Z'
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

- `playwright.config.ts` serves builds on the explicit `E2E_BASE_URL` using Vite Preview. Set `E2E_API_URL`, `E2E_SUPABASE_URL`, `E2E_SUPABASE_ANON_KEY` and `E2E_SUPABASE_SERVICE_ROLE_KEY` for the local stack. Build with the matching `VITE_API_URL`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. The branch uses ports 5197 and 3197.
- Import `test` from `e2e/fixtures/local` to use the owned user, link callback, shared browser context for a second tab and temporary offline state. Pass a verify link obtained from the test inbox to `followMagicLink` in the same context that requested it.
- TASK-106 can set `E2E_PWA_UPDATE=1` to run `pwa-update.spec.ts` in Chromium. Copy its first build to `apps/web/.turbo/task-106/live` and build its replacement in `apps/web/dist`. The same config serves the disposable first build while the test swaps it. Import the shared fixture in that spec when integrating it.
- TASK-128 extends `e2e/pwa-webkit.spec.ts` with masking after offline restart and PIN unlock.

## Verification

- **#1.** A temporary Chromium probe failed after completing the link callback and opening an Account. The admin lookup by UUID found the independent two-hour-old control user with the same prefix. The failed test's user returned 404. The verifier then removed its control user by UUID.
- **#2.** `bun run --filter @magermoney/web build` produced the PWA and its service worker. `bun run --filter @magermoney/web test:e2e` passed two Chromium tests at 390 × 844 and one WebKit test. WebKit verified the visible Account, a successful browser request to the configured Accounts API and service-worker control. An external `E2E_API_URL` exited with code 1 before loading fixtures.
- **#3.** The temporary Chromium probe also verified the real PKCE callback through the local mailbox, signed-in state in the second tab and restoration after offline mode. It then forced a matcher failure. A scanner found all three classes in each positive control (stdout, compressed trace and attachment). It found zero tokens, email addresses or amounts in the failed test's output and results directory. The directory contained only Playwright's last-run metadata. Smoke and Month close passed in the normal Chromium run.
- `bun run lint`, `bun run lint:boundaries-check`, `bun run typecheck` and `bun run --filter @magermoney/web test` passed. The web tests ran 1,184 cases across 136 files.
- Parsed the workflow, checked its shell step with `bash -n` and ran that step's build and test commands on the existing local stack. The GitHub Actions job, Ubuntu browser setup and fresh Supabase startup in that job remain unverified. The TASK-106 update scenarios remain on their own branch and were not part of this run.
