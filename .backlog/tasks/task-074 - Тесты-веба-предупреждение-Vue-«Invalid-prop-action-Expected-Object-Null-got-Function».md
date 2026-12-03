---
id: TASK-074
title: >-
  Тесты веба: предупреждение Vue «Invalid prop action: Expected Object | Null,
  got Function»
status: Done
assignee:
  - '@claude'
created_date: '2026-12-03T15:41:36Z'
updated_date: '2026-12-03T15:46:12Z'
labels:
  - web
  - testing
dependencies: []
references:
  - apps/web/src/shared/layout/AppHeader.vue
  - apps/web/src/shared/layout/page-bar.ts
type: bug
ordinal: 72000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Замечено агентами TASK-040 и TASK-073 независимо: в полном прогоне тестов apps/web Vue предупреждает «Invalid prop: type check failed for prop action. Expected Object | Null, got Function» в тестах AccountsPage, AccountDetailPage и DashboardPage. Проп action с типом PageAction | null объявлен у AppHeader (apps/web/src/shared/layout/AppHeader.vue); где-то в него попадает функция. Неизвестно, ошибка ли это тестовой обвязки или настоящая передача функции вместо PageAction в приложении: во втором случае кнопка в шапке может не работать.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Найден источник: тестовая обвязка или код приложения, вывод записан в задаче
- [x] #2 Полный прогон тестов apps/web проходит без этого предупреждения
- [x] #3 Если виноват код приложения — тест ловит передачу функции вместо PageAction
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Red: в test/AppHeader.test.ts тест «is drawn once the screen hands it something to hold» проверяет, что экран, отдавший только заголовок, оставляет правый угол пустым (нет page-action). Сейчас он падает: дефолт пропа Claiming.action отдаёт AppHeader функцию, и кнопка рисуется.
2. Green: дефолт пропа Claiming.action меняется на () => null. У пропа с type: Function Vue берёт default как значение, а не как фабрику.
3. Проверка: полный прогон apps/web с --reporter=default без «Invalid prop»; lint, typecheck, test по apps/web.
4. Всё, что найдено вне критериев, уходит комментариями в задачу и координатору.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Источник — тестовая обвязка, не код приложения.
- Полный прогон apps/web (vitest 5, --reporter=default) даёт ровно 2 предупреждения «Invalid prop … action … got Function», оба в test/AppHeader.test.ts: «is drawn once the screen hands it something to hold» (стек <AppHeader action=fn title="Home">) и «shows the screen its name, and only at phone width» (<AppHeader action=fn title="Alfa Bank">). В AccountsPage, AccountDetailPage и DashboardPage их нет; AccountsPage.test.ts монтирует AppShell, и он чистый.
- Причина: у вспомогательного компонента Claiming проп action объявлен как { type: Function, default: () => () => null }. Для пропа с type: Function Vue не вызывает default как фабрику и берёт его как значение, поэтому props.action() у titling(...) возвращает () => null, и usePageAction кладёт в бар функцию.
- Код приложения: все 11 вызовов usePageAction (Rates, Currencies, Savings, Goal, Plan, IncomeSource, Accounts, AccountDetail, AccountForm, Asset) возвращают объект PageAction или null. DashboardPage usePageAction не вызывает. Кнопка в шапке в живом приложении не задета, поэтому проверка в Playwright не нужна (бриф требует её только при вине кода приложения).
- Побочный эффект бага: в тесте «is drawn once…» шапка с одним заголовком считалась нарисованной из-за мусорного action, то есть правило «заголовка достаточно» по сути не проверялось.
- Почему в прогоне агента предупреждений не видно: vitest 5 при CLAUDECODE=1 включает агентский репортёр и глушит консоль прошедших тестов. Видно только с --reporter=default.
- UI, разметку и суммы задача не трогает, поэтому ux-patterns, /impeccable, /frontend-design и money-invariants не нужны.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-03T15:45:54Z

---

Вне скоупа, не чинил:
1. «[VUE_ROUTER_R0004] No match found for location with path "/goals"» шумит в тестах, которые монтируют шапку или нижнюю навигацию на своём роутере без маршрута /goals, а NAV его содержит: AppHeader (52), shell (18), bottom-nav (12), PlanPage (10), AccountFormPage (4), AccountsPage (2).
2. «[Vue warn]: injection "Symbol(router)" not found» — 7 раз в test/SettingsPage.test.ts: экран монтируется без роутера.
3. Для агентов: vitest 5 при CLAUDECODE=1 включает агентский репортёр и глушит консоль прошедших тестов. «bunx vitest run 2>&1 | grep "Invalid prop"» в сессии агента ничего не находит; предупреждения видны только с --reporter=default.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Источник — тестовая обвязка, не код приложения. Во вспомогательном компоненте Claiming в apps/web/test/AppHeader.test.ts проп-функция action был объявлен с default: () => () => null. У пропа с type: Function Vue берёт default как значение, а не как фабрику, поэтому экран из titling(...) клал в бар функцию () => null. Отсюда два предупреждения «Invalid prop action … got Function», оба в AppHeader.test.ts (стеки title="Home" и title="Alfa Bank"). В тестах AccountsPage, AccountDetailPage и DashboardPage их нет: туда их, видимо, приписали из-за перемешанного вывода.

Изменения (коммит 471c237, только тест):
- дефолт стал () => null, рядом комментарий о семантике default у Function-пропа;
- тест «is drawn once the screen hands it something to hold» проверяет, что экран, отдавший бару только заголовок, оставляет угол действия пустым. До правки этот тест падал (AssertionError: expected true to be false), потому что шапку держал открытой мусорный action, и правило «заголовка достаточно» на деле не проверялось.

Критерий №3 условный: код приложения не виноват, все 11 вызовов usePageAction возвращают PageAction или null. Кнопка в шапке живого приложения не задета, поэтому проверка в Playwright не проводилась.

Проверка: vitest run --reporter=default по apps/web — 96 файлов, 618 тестов, «Invalid prop» 0 (было 2); turbo lint, typecheck и test по @magermoney/web зелёные.

Вне скоупа (в комментарии): шум роутера про /goals в 6 тестовых файлах; «injection Symbol(router) not found» в SettingsPage.test.ts; агентский репортёр vitest 5 при CLAUDECODE=1 прячет консоль прошедших тестов.
<!-- SECTION:FINAL_SUMMARY:END -->
