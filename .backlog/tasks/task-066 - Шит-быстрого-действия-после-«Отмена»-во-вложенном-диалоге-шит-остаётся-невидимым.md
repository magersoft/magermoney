---
id: TASK-066
title: >-
  Шит быстрого действия: после «Отмена» во вложенном диалоге шит остаётся
  невидимым
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T16:06:27Z'
updated_date: '2026-12-03T14:41:47Z'
labels:
  - web
  - ui
dependencies: []
references:
  - packages/ui/src/components
type: bug
ordinal: 64000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-064. Когда внутри QuickActionSheet открывается AlertDialog (удаление записи остатка, удаление расхода в ExpenseSheet) и пользователь жмёт «Отмена», шит остаётся открытым, но невидимым: opacity 0, translateY 24px. Экран затемнён, выйти можно только по Escape или тапу по фону. Причина, по наблюдению агента: reka-ui переключает pointer-events у слоя шита при открытии и закрытии вложенной модалки, перерисовка заново накладывает стартовый стиль motion-v sheetUp.initial, а анимация повторно не запускается. Место правки — packages/ui QuickActionSheet.vue.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 После «Отмена» во вложенном диалоге шит снова видим и интерактивен
- [ ] #2 Поведение проверено и в RecordBalanceSheet, и в ExpenseSheet
- [ ] #3 Регрессионный тест ловит невидимый шит
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Воспроизвести и подтвердить причину (happy-dom с хостом на шаблоне, как в RecordBalanceSheet/ExpenseSheet; затем живой Chromium).
2. Регрессионный тест в packages/ui/test/quick-action.test.ts: шит + соседний AlertDialog в хосте на шаблоне; после прибытия шита открыть диалог, нажать «Отмена» — панель видима (opacity 1, translateY(0)) и принимает касания (pointer-events не none). Тест должен упасть на текущем коде по этой причине.
3. Починка в QuickActionSheet.vue: развернуть обёртку по гайду reka-ui — DialogContent/DialogOverlay as-child снаружи, Motion внутри, чтобы стиль слоя reka приходил в Motion как attrs и Motion сам собирал style из актуальных значений. Пресеты sheetUp/fade не меняются.
4. После зелёного — мутационная проверка: вернуть старую обёртку и убедиться, что тест краснеет.
5. Проверить потребителей: RecordBalanceSheet и ExpenseSheet (тесты apps/web + живой Chromium в Playwright на порту 5176), плюс что «+», перевод и поступление открываются и закрываются как раньше.
6. /impeccable по затронутому UI, ux-patterns по паттерну bottom sheet/модалки, money-invariants не нужен (нет сумм/дат/запросов), lint/typecheck/test, коммит через /git-commit.
<!-- SECTION:PLAN:END -->
