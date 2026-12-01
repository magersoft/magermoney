---
id: TASK-040
title: 'Форма счёта: валюта по умолчанию из отображаемой, а не USD'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-19T13:25:00Z'
updated_date: '2026-12-01T16:04:48Z'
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
- [x] #1 Новая форма счёта открывается в отображаемой валюте
- [x] #2 Пока список валют и профиль не пришли, поле следует за ними; после ручного выбора значение больше не меняется
- [x] #3 Правка счёта по-прежнему показывает валюту самого счёта
- [x] #4 Тест покрывает значение по умолчанию и ручной выбор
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
RED: 3 из 4 новых тестов упали с expected 'USD' to be 'EUR' (жёсткий USD); тест правки проходил сразу (фиксирует текущее поведение) и доказан мутацией. GREEN: AccountFormPage повторяет правило ExpenseSheet/IncomeSourceSheet: currency стартует с '', defaultCurrency = отображаемая, если подключена, иначе первая из /currencies; watch immediate пишет в поле, пока currencyPicked=false; флаг ставят загрузка редактируемого счёта и @update:model-value пикера. Бар и submit не сохраняют счёт с пустой валютой (тест на это добавлен отдельным RED: кнопка в баре не блокировалась).
Мутации после GREEN, каждая краснит ровно свой тест: M1 ручной выбор не ставит флаг; M2 правка не ставит флаг; M3 нет отката на первую валюту; M4 нет защиты в submit.
ux-patterns (selection-input, Best Practices): «Provide a default or pre-selected option when applicable» → поле открывается в отображаемой валюте; «Don't change the order or content of options unexpectedly» → после ручного выбора или загрузки счёта значение не трогаем. Разметку поля не менял: тот же AppCurrencySelect, только v-model разложен на :model-value + @update:model-value.

Проверка: apps/web/test/AccountFormPage.test.ts — 14/14 (трижды подряд). AC1 — «opens a new account in the currency the screens already report in» и «opens on the first connected currency when the report one is not connected» (мутация M3). AC2 — «follows the display currency until the person picks one, and never after»: /me отдаётся позже списка, поле переходит USD→EUR, следует за set(RUB), после pickCurrency(USD) set(EUR) его не двигает (мутация M1). AC3 — «keeps the currency of the account being edited when the profile comes late» (мутация M2). AC4 — сами эти тесты. Дополнительно: пустая валюта не сохраняется (M4), подпись «Текущий остаток» без висящего « · », пока валюты нет (M5, позитивный контроль «· EUR»).
turbo lint+typecheck+test --filter=@magermoney/web --force: 4/4 задач, 83 файла, 443 теста. impeccable detect --changed: []. Живой браузер не гонял: нужен свой пользователь с онбордингом и подключёнными валютами, а поведение целиком клиентское и проверено в DOM на тех же zod-формах ответов. money-invariants не запускал: суммы, даты, user-запросы и многотабличные записи не затронуты. Новых строк интерфейса нет, humanize-text не нужен.
Под нагрузкой (load avg 121) два старых теста этого файла с combobox однажды упали по таймауту и прошли в следующих трёх прогонах.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-01T16:04:48Z

---

Вне скоупа, не чинил: правило валюты по умолчанию (computed defaultCurrency + watch + флаг currencyPicked) теперь одинаково скопировано в три формы: ExpenseSheet, IncomeSourceSheet и AccountFormPage. Кандидат на общий composable в @/modules/rates (например useDefaultCurrency(currencies, picked)), чтобы четвёртая форма не разошлась с остальными. Отдельно: в полном прогоне тестов web есть Vue warn 'Invalid prop: type check failed for prop "action". Expected Object | Null, got Function' — не из AccountFormPage.test.ts (там 0 предупреждений), источник не искал.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
AccountFormPage больше не подставляет USD: новая форма счёта открывается в отображаемой валюте, а если она не подключена — в первой из /me/currencies. Правило то же, что в ExpenseSheet и IncomeSourceSheet: поле идёт за списком валют и профилем, пока его не займёт редактируемый счёт или ручной выбор, и после этого не меняется. Пока список не пришёл, валюта пустая: кнопка в баре заблокирована, submit ничего не отправляет, подпись начального остатка без висящего кода.

Проверено: 5 новых компонентных тестов плюс позитивный контроль подписи, каждый тест доказан мутацией (M1–M5); web lint, typecheck и 443 теста зелёные. Коммит 9e772d8 в task-040.

Риски и follow-up: правило валюты по умолчанию теперь скопировано в три формы (комментарий в задаче); живой браузер не гонялся.
<!-- SECTION:FINAL_SUMMARY:END -->
