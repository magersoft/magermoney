---
id: TASK-039
title: 'Фикстура income-mount: профиль с невалидным uuid ломает /me в тестах'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-19T13:25:00Z'
updated_date: '2026-12-01T16:04:17Z'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Разведка до кода: только валидный uuid даёт 437/437 зелёных, ничего не меняется, потому что профиль фикстуры был в USD, а useDisplayCurrency без профиля падает на USD же. Профиль в USD неотличим от сломанного /me, поэтому фикстура переведена в EUR (reportingCurrencies [EUR, USD]); курс EUR->USD 1.16 в фикстуре уже был.
RED: test/income-mount.test.ts получил USD вместо EUR. С одним только uuid: текущая USD, список USD,EUR, то есть /me уже резолвится, но валюта неотличима от запасной.
После перевода в EUR упали 5 тестов, все чинены по существу, ожидания посчитаны руками: AssetsSegment 30000 USD / 1.16 = 25 862,07 EUR; BudgetsSegment 1000 EUR + 100/1.2 = 1 083,33 EUR, код валюты теперь у строки в USD, а строка в EUR (валюта экрана) идёт без кода; IncomeSegment 765 / 1.16 = 659,48 EUR; IncomeSourceFormPage: новый источник открывается в валюте профиля EUR. Пятый (правка источника, PATCH) падал каскадом: упавший тест 2 не доходил до unmount, его шторка оставалась в body, и тест 3 нажимал чужую кнопку; отдельно он зелёный, багов приложения не найдено.
Мутации: id 'u' и отдельно профиль в USD с валидным uuid — каждая роняет 6 тестов (сторож + 4 починенных + каскад); откачено.
UI не трогал: /frontend-design, /impeccable, /animate, /humanize-text и ux-patterns не применимы (правки только в тестах, без разметки и текста интерфейса).
Гейты: при одном из четырёх полных прогонов turbo lint+typecheck+test упали 2 теста в одном файле, имена не попали в обрезанный вывод; три следующих полных прогона и 5 прогонов затронутых файлов с --sequence.shuffle зелёные, похоже на нагрузку от параллельных агентов.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-01T16:04:14Z

---

Вне скоупа: та же дыра есть в тестах со своим локальным профилем id 'u' и валютой USD: apps/web/test/AccountsPage.test.ts, ExpensesSegment.test.ts, TransferSheet.test.ts (4 места). Их /me тоже не проходит ProfileDtoSchema, и тесты идут на запасной USD. Не чинил.

---

author: @claude
created: 2026-12-01T16:04:17Z

---

Вне скоупа: тесты, которые монтируют шторку в document.body и размонтируют её последней строкой, при падении утверждения оставляют её в body, и следующий тест в файле падает каскадом на чужой разметке (видно на IncomeSourceFormPage). Можно размонтировать в afterEach. Не чинил.

---
<!-- COMMENTS:END -->
