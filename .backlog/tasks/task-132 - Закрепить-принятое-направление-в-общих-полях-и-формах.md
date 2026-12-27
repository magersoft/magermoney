---
id: TASK-132
title: Закрепить принятое направление в общих полях и формах
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-27T12:49:33Z'
updated_date: '2026-12-27T16:40:00Z'
labels:
  - redesign
  - после дизайна
milestone: m-3
dependencies:
  - TASK-131
references:
  - docs/design/ux-redesign-plan-2026-12.md
  - docs/design/direction.md
ordinal: 130000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Находки X-3. Начать только после зафиксированного принятия design-direction координатором. Сослаться на принятую ревизию в задаче. Определить на её основе один способ входа в создание и повторно используемые поля с подписью, фокусом и ошибкой. Не менять модель данных или прототип.

После дизайна. Внешняя зависимость — принятое направление design-direction и доступная в базе реализация затронутых образцов. Ветка task-132. Общий этап до экранов TASK-133–141 и сборки мастера TASK-122. Ограничиться общими элементами и точками входа, сценарии и вёрстку отдельных экранов оставить их задачам.

Общие файлы и возможные конфликты — packages/ui/src/components, modules/accounts/ui/{AccountFormPage,FormFieldRow}, modules/income/ui/IncomeSourceSheet, modules/expenses/ui/ExpenseSheet, modules/budgets/ui/BudgetFormPage, modules/goals/ui/GoalFormPage, modules/assets/ui/AssetFormPage, apps/web/src/locales/{ru,en}.json и тесты этих экранов.

Источник — ux-audit a95a1cc, docs/design/ux-audit-2026-12.md. Правила проверки и порядок с фазой 6 — в приложенной карте.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 X-3. Приложены ссылка на решение о принятии и сравнение форм счёта, дохода или расхода, бюджета и цели или актива рядом. Поля выглядят и открываются согласованно, исключения объяснены различиями ввода.
- [x] #2 На 320 и 390 в двух темах доступны подпись, фокус, обязательность и исправление ошибки. Проверены создание и редактирование с клавиатуры, валидация и отмена без записи.
- [x] #3 Общие элементы доступны потребителям через публичные точки входа. Прямые ссылки на формы, возврат, существующие сохранение и проверки черновика не сломаны.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Снять формы «до»: счёт, источник, расход, бюджет, цель, актив на 320, 390 и 1440 в двух темах.
2. packages/ui: одна оболочка поля (граница line-strong, подпись, «необязательно», подсказка, ошибка, фокус) и строки на ней: InputRow, SelectRow, MoneyRow, PercentRow, TextRow, SwitchRow, CurrencySelect, CountrySelect. Сначала падающие тесты.
3. apps/web/src/shared/forms: экран-форма (заголовок, колонка 32rem, ошибка сервера над кнопкой, кнопка последней) и проверка полей по правилу Q-6 (нажатие отмечает каждое неверное поле, курсор в первом).
4. Перевести счёт, источник дохода, расход, правку бюджета, цель и актив. Источник и расход по ссылке открываются экраном, лист расхода остаётся за «+». Мастер бюджета получает общие поля, его шаги меняет TASK-139.
5. Инструкция следующим агентам в direction.md.
6. Клавиатура, валидация, отмена, текст 200 %, ru и en, Chromium и WebKit, снимки «после», lint, boundaries, typecheck, Vitest, затронутый e2e.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Решение о принятии: координатор принял направление «Рельеф» 27.12.2026 после второго независимого критика. Ревизия 2792ffc в локальной main, docs/adr/0020-webgl-scenes-with-threejs.md (accepted), docs/design/direction.md. Владелец поручил координатору принимать решения сам.

Сделано: оболочка поля и строки в packages/ui, экран формы в apps/web/src/shared/forms (EntityForm, useFormCheck, useEdited, FormSection). На них переведены счёт, источник, расход, правка бюджета, цель, актив; поля мастера бюджета, поступления, перевода и фильтра счетов тоже общие. Инструкция: «Поля и формы» в docs/design/direction.md.
Решения: расход из «+» остался листом, по адресу открывается экраном, логика общая (useExpenseForm). Отказ сервера стоит над кнопкой вместо тоста. Второй кнопки в шапке счёта нет.
Проверено: Vitest web 1867, ui 979; lint, границы, типы; e2e entity-forms и amounts-hidden в Chromium и WebKit, smoke, month-close, storage-startup, pwa-update в Chromium. Сравнение «до» и «после» и отчёт: /tmp/task-132-report.
Не проверено: настоящий телефон и программа чтения с экрана.
<!-- SECTION:NOTES:END -->
