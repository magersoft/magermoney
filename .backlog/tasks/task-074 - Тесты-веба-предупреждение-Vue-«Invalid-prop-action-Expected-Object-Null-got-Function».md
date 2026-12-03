---
id: TASK-074
title: >-
  Тесты веба: предупреждение Vue «Invalid prop action: Expected Object | Null,
  got Function»
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T15:41:36Z'
updated_date: '2026-12-03T15:42:23Z'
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
- [ ] #1 Найден источник: тестовая обвязка или код приложения, вывод записан в задаче
- [ ] #2 Полный прогон тестов apps/web проходит без этого предупреждения
- [ ] #3 Если виноват код приложения — тест ловит передачу функции вместо PageAction
<!-- AC:END -->
