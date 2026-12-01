---
id: TASK-039
title: 'Фикстура income-mount: профиль с невалидным uuid ломает /me в тестах'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-19T13:25:00Z'
updated_date: '2026-12-01T15:58:15Z'
labels:
  - tech-debt
  - web
dependencies: []
references:
  - docs/discovery/phase-3-execution-ledger.md
  - apps/web/test/fixtures/income-mount.ts
type: bug
ordinal: 37000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено при финальном ре-ревью фазы 3. apps/web/test/fixtures/income-mount.ts отдаёт профиль, у которого id не uuid, поэтому запрос /me в тестах с этой фикстурой никогда не резолвится, и тесты проходят на запасной валюте вместо профильной. Они зелёные, но проверяют не тот путь — тихая дыра в покрытии.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Профиль в фикстуре имеет валидный uuid и /me резолвится
- [ ] #2 Тесты, использующие фикстуру, проверяют валюту из профиля, а не запасную
- [ ] #3 Если после починки какой-то тест падает, он чинится по существу, а не возвратом старой фикстуры
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. RED: новый test/income-mount.test.ts монтирует пробник через mountAt/apiOf и требует, чтобы экран получил валюту профиля (EUR) и список отчётных валют [EUR, USD]. Сейчас /me не проходит ProfileDtoSchema (id не uuid), экран получает запасную USD и пустой список, тест красный по нужной причине.
2. GREEN: в фикстуре валидный uuid и профиль в EUR (не в USD). Запасная валюта useDisplayCurrency равна USD, поэтому профиль в USD не отличим от сломанного /me; EUR их различает, и курс EUR->USD в фикстуре уже есть.
3. Тесты, которые после этого падают (разведка: AssetsSegment, BudgetsSegment, IncomeSegment, IncomeSourceFormPage x2, второй из них каскадом от первого), чинить по существу: ожидания в EUR, посчитанные руками по курсам фикстуры; строки в чужой валюте показывают свой код.
4. Мутационная проверка: вернуть id 'u' (и отдельно профиль в USD) и убедиться, что сторожевой тест и починенные тесты краснеют; откатить.
5. Гейты apps/web: lint, typecheck, test; агент money-invariants по диффу; коммит через /git-commit.
6. Те же невалидные профили в AccountsPage/ExpensesSegment/TransferSheet тестах вне скоупа: комментарий в задачу и координатору.
<!-- SECTION:PLAN:END -->
