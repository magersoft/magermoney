---
id: TASK-063
title: 'e2e smoke: создание счёта падает на поле страны'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-24T11:24:00Z'
updated_date: '2026-12-01T19:23:55Z'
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
- [x] #1 Smoke выбирает страну через комбобокс так же, как это делает человек (роль/опция, а не fill по testid обёртки)
- [x] #2 bunx playwright test в apps/web проходит целиком против локального Supabase
- [x] #3 Шаг «Обновить остаток» на странице счёта в smoke проходит на новом шите из TASK-062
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Smoke переписан под актуальный UI (только apps/web/e2e/smoke.spec.ts, не закоммичено): страна — кнопка поля «Страна» → combobox «Страна или код» → option «Россия»; остаток проверяется на account-card («$10,00»/«$50,00»/«$1 050,00»); перевод, источник дохода и поступление — через QuickActionSheet (quick-action-amount/confirm), поступление — из «Добавить» → radio «Поступление»; доход — плитка dash-stat-income; ожидание сохранения источника — URL /plan/income/<uuid> (прежний /\/plan/ совпадал с формой и давал гонку). Префикс пользователей — E2E_EMAIL_PREFIX (локально task063-e2e-). Шаг «Обновить остаток» проходит; мутация $10,00→$11,00 ловится на строке 138. Прогоны: 1/1, 4/4, 10/10 (serial, с пробой), 9/10 serial — один таймаут «not stable» на radio «Поступление»; проба показала, что лист успокаивается <1 с во всех 10 прогонах, причина единичного сбоя не установлена. Не сделано: lint/typecheck/test, коммит, финализация.

Дополнение (после паузы): сделано всё, что выше значилось как «не сделано». bunx turbo run lint typecheck test --filter=@magermoney/web: 4/4 successful, 83 файла / 437 тестов; eslint e2e и prettier по спеку чистые (lint-скрипт web e2e не покрывает, typecheck покрывает). Финальный прогон smoke на коммитнутом файле: 3/3 serial (--workers=1 --repeat-each=3). После прогонов пользователей task063-e2e-* в общей БД: 0 из 25. Коммит 7898421 (только apps/web/e2e/smoke.spec.ts). UI не менялся, поэтому ux-patterns MCP и UI-скиллы (frontend-design, impeccable, animate, humanize-text) не применялись; money-invariants не нужен — изменён только e2e-тест, без кода сумм, дат и запросов.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-01T16:06:57Z

---

Вне скоупа: у кнопки поля страны (CountrySelect в packages/ui, ComboboxTrigger) доступное имя — дефолтный английский «Show popup» от reka-ui вместо «Страна …»; скринридер не узнаёт поле. Затрагивает форму счёта и фильтр счетов. Также createUser в smoke не проверяет error (под 8 параллельными воркерами падал TypeError вместо причины).

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Smoke (apps/web/e2e/smoke.spec.ts) снова проходит целиком против локального Supabase.

Что изменилось:
- Страна выбирается как человеком: кнопка поля «Страна» → поиск в combobox «Страна или код» → option «Россия», с проверкой, что выбор виден в поле.
- Остальные шаги переписаны под текущий UI: остаток проверяется на account-card в формате «$1 050,00»; перевод, источник дохода и поступление идут через QuickActionSheet; поступление — из «Добавить» → «Поступление»; доход месяца — плитка dash-stat-income.
- Убрана гонка: шаг источника ждал /\/plan/, что совпадало с URL самой формы; теперь ждёт /plan/income/<uuid>.
- E2E_EMAIL_PREFIX (по умолчанию e2e-) отделяет пользователей прогона в общей БД.

Проверка: шаг «Обновить остаток» из TASK-062 проходит, подмена $10,00→$11,00 ловится; smoke 3/3 serial на финальном файле, ранее 10/10 и 9/10; lint/typecheck/test web зелёные.

Риски и follow-up (в комментарии): единичный сбой 1/10 — radio «Поступление» «not stable» 30 с, проба показала, что лист успокаивается <1 с, причина не найдена; у кнопки поля страны доступное имя «Show popup» вместо «Страна» (a11y, packages/ui CountrySelect); createUser в smoke не проверяет error.
<!-- SECTION:FINAL_SUMMARY:END -->
