---
id: TASK-070
title: 'Шит быстрого действия: описание не связано с диалогом для экранных читалок'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T14:58:17Z'
updated_date: '2026-12-03T15:00:20Z'
labels:
  - ui
  - a11y
dependencies: []
references:
  - packages/ui/src/components/quick-action/QuickActionSheet.vue
type: bug
ordinal: 68000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-066. Когда в QuickActionSheet передан description, DialogDescription не связывается с диалогом, и aria-describedby пропадает. Экранная читалка не зачитывает пояснение, которое видит зрячий пользователь.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 С переданным description у диалога есть aria-describedby, указывающий на текст описания
- [ ] #2 Без description атрибута нет и reka-ui не предупреждает в консоли
- [ ] #3 Тест проверяет оба случая
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Причина: DialogContentImpl в reka-ui собирает свой aria-describedby (rootContext.descriptionId) и затем mergeProps(..., $attrs). Наш биндинг :aria-describedby="description ? undefined : ''" всегда кладёт ключ в $attrs, и undefined затирает id описания; без описания остаётся пустой aria-describedby="".
2. TDD: в packages/ui/test/quick-action.test.ts два падающих теста — (а) с description у панели role=dialog есть aria-describedby, равный id узла с текстом описания; (б) без description атрибута нет вовсе и console.warn от reka не звучит (spy на console.warn). Убедиться, что падают по правильной причине.
3. Фикс в QuickActionSheet.vue: ключ aria-describedby передаётся только без описания и со значением undefined (документированный в reka способ отказаться от описания); с описанием ключа нет, и reka ставит свой id. $attrs экрана сохраняются.
4. Проверить остальные диалоги packages/ui (SheetContent, AlertDialogContent) и их вызовы; найденное — комментарием в задачу, не чинить.
5. ux-patterns MCP по паттерну модального bottom sheet; /impeccable аудит затронутого; lint, typecheck, test по packages/ui и apps/web; коммит через /git-commit.
<!-- SECTION:PLAN:END -->
