---
id: TASK-070
title: 'Шит быстрого действия: описание не связано с диалогом для экранных читалок'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T14:58:17Z'
updated_date: '2026-12-03T15:02:38Z'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Причина подтверждена пробой на чистом reka-ui 2.10.4 (DialogContent + Motion as-child): ключа нет → aria-describedby=reka-dialog-description-*, висит и reka пишет "Missing Description"; '' → пустой aria-describedby=""; undefined → атрибута нет, предупреждения нет. DialogContentImpl делает mergeProps({aria-describedby: descriptionId}, $attrs), поэтому ключ со значением undefined затирает id.
RED: два новых теста в packages/ui/test/quick-action.test.ts падали по нужной причине — с description aria-describedby=null; без description атрибут был (пустой). Первая версия тестов оставляла панель в документе при падении, и второй тест находил чужую панель — переписаны с try/finally и поиском по role=dialog.
GREEN: v-bind="props.description ? $attrs : { 'aria-describedby': undefined, ...$attrs }" — с описанием ключа нет, без него undefined; aria-describedby экрана, если он его передаст, по-прежнему побеждает.
Мутации после GREEN: (М1) ключ не передаётся никогда → краснеет тест без описания на console.warn (позитивный контроль: шпион ловит предупреждение reka); (М3) undefined всегда → краснеет тест с описанием; исходный код → краснеют оба. Восстановлено, 25/25.
<!-- SECTION:NOTES:END -->
