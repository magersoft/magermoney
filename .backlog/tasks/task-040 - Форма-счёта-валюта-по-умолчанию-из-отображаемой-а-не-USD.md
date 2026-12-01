---
id: TASK-040
title: 'Форма счёта: валюта по умолчанию из отображаемой, а не USD'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-19T13:25:00Z'
updated_date: '2026-12-01T15:54:18Z'
labels:
  - tech-debt
  - web
dependencies: []
references:
  - docs/discovery/phase-3-execution-ledger.md
type: chore
ordinal: 38000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up финального ревью фазы 3. Формы расхода и источника дохода открывают новую строку в отображаемой валюте (useDisplayCurrency из @/modules/rates) с откатом на первую валюту из /currencies. AccountFormPage остался единственным, кто жёстко подставляет USD: в фазе 2 ему нечего было зеркалить. Для человека, который живёт в рублях или евро, это лишнее переключение в каждой форме счёта.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Новая форма счёта открывается в отображаемой валюте
- [ ] #2 Пока список валют и профиль не пришли, поле следует за ними; после ручного выбора значение больше не меняется
- [ ] #3 Правка счёта по-прежнему показывает валюту самого счёта
- [ ] #4 Тест покрывает значение по умолчанию и ручной выбор
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. RED: в apps/web/test/AccountFormPage.test.ts тесты по образцу ExpenseFormPage/IncomeSourceFormPage (resetDisplayCurrency в beforeEach, /me с defaultCurrency и reportingCurrencies):
   a) новая форма открывается в отображаемой валюте (RUB при USD первой в /me/currencies), а если её нет в подключённых — в первой из списка;
   b) пока не выбрано руками, поле идёт за отображаемой валютой (set() меняет поле — позитивный контроль); после pickCurrency смена отображаемой валюты поле не двигает;
   c) правка счёта показывает валюту счёта, а не отображаемую.
   Проверить, что каждый тест падает по своей причине (жёсткий USD), а не из-за опечатки.
2. GREEN: в AccountFormPage.vue currency стартует с '', флаг currencyPicked (ставит watch существующего счёта и ручной выбор через @update:model-value), computed defaultCurrency + watch immediate — тот же код, что в ExpenseSheet/IncomeSourceSheet. complete и submit требуют непустую валюту, как valid в соседних формах.
3. Мутации после GREEN: убрать флаг ручного выбора, убрать флаг из watch правки, убрать откат на первую валюту — каждая должна краснить свой тест.
4. lint/typecheck/test для @magermoney/web, /impeccable-аудит затронутого поля, коммит через /git-commit.
<!-- SECTION:PLAN:END -->
