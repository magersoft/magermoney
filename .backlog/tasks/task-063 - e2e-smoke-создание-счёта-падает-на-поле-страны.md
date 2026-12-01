---
id: TASK-063
title: 'e2e smoke: создание счёта падает на поле страны'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-24T11:24:00Z'
updated_date: '2026-12-01T15:54:50Z'
labels:
  - testing
  - frontend
dependencies: []
references:
  - apps/web/e2e/smoke.spec.ts
type: bug
ordinal: 61000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Playwright smoke (`apps/web/e2e/smoke.spec.ts`) падает на строке 115: `page.getByTestId('form-country').fill('RU')`. Поле страны в форме счёта стало комбобоксом (`data-slot="combobox"`, CountrySelect), а тест всё ещё заполняет его как обычный input — Playwright отвечает «Element is not an <input>…». Из-за этого smoke не доходит ни до одного шага после создания счётов. В TASK-062 шаг «Обновить остаток» в этом тесте переписан под новый шит (`balance-form`, `quick-action-amount`, `quick-action-confirm`), но ни разу не запускался — его нужно проверить, когда тест снова пройдёт. Локальный запуск: E2E_SUPABASE_URL / E2E_SUPABASE_SERVICE_ROLE_KEY / E2E_SUPABASE_ANON_KEY из `bunx supabase status -o env`, затем `bunx playwright test` в apps/web.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Smoke выбирает страну через комбобокс так же, как это делает человек (роль/опция, а не fill по testid обёртки)
- [ ] #2 bunx playwright test в apps/web проходит целиком против локального Supabase
- [ ] #3 Шаг «Обновить остаток» на странице счёта в smoke проходит на новом шите из TASK-062
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Поднять API (3000) и web (5173) против общего локального Supabase, прогнать smoke и воспроизвести падение на form-country (воспроизведено: «Element is not an <input>…»).
2. Переписать выбор страны как у человека: открыть поле страны (кнопка-триггер комбобокса по роли и подписи), набрать поиск в combobox-поле, выбрать option по роли и имени; проверить, что в поле видна выбранная страна.
3. Прогонять smoke до конца, по одному падению за раз: падение из-за изменившейся вёрстки — чинить селектор теста под актуальный UI (предпочтительно роли/подписи); падение из-за бага приложения — описать комментарием в задаче и сообщить координатору, не чинить.
4. Отдельно убедиться, что шаг «Обновить остаток» (balance-form, quick-action-amount, quick-action-confirm из TASK-062) проходит.
5. Префикс e2e-пользователей сделать переопределяемым через E2E_EMAIL_PREFIX (по умолчанию e2e-), локально гонять с task063-e2e-, чтобы не трогать чужих пользователей общей БД.
6. lint/typecheck/test по apps/web, два прогона smoke подряд зелёные, коммит через /git-commit, финализация задачи, merge_ready координатору.
<!-- SECTION:PLAN:END -->
