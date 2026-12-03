---
id: TASK-070
title: 'Шит быстрого действия: описание не связано с диалогом для экранных читалок'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T14:58:17Z'
updated_date: '2026-12-03T15:05:28Z'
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
- [x] #1 С переданным description у диалога есть aria-describedby, указывающий на текст описания
- [x] #2 Без description атрибута нет и reka-ui не предупреждает в консоли
- [x] #3 Тест проверяет оба случая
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

ux-patterns MCP: pattern_advisor свёл bottom sheet к паттерну Modal (confidence 0.2); его раздел Accessibility — только клавиатура и возврат фокуса, про aria-describedby ничего. check_accessibility (modal, AA) по отрендеренной разметке обоих случаев и review_code по шаблону — 0 замечаний, все критерии в notVerified. Принял: клавиатура и фокус уже дают reka и существующие тесты; связку описания доказывают новые тесты, а не MCP.
/impeccable audit: detect --changed = [], 19/20; находки вне компонента — комментарием в задаче. Живой прогон приложения и экранной читалки не делал: изменение — один атрибут, результат в DOM закреплён тестами.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-03T15:04:03Z

---

Вне скоупа TASK-070, не чинил. Проверил остальные диалоги packages/ui и их вызовы в apps/web.
1) ManualRateSheet.vue и PeriodSheet.vue (apps/web): SheetContent без SheetDescription и без отказа от описания — aria-describedby указывает на id reka, которого нет в документе, и reka пишет в консоль "Missing Description". Проверено пробой на reka-ui 2.10.4: если ключ не передан, получается ровно это. Лечится :aria-describedby="undefined", как в MarkField, AvatarSheet и AccountsFilterSheet.
2) SheetContent.vue (packages/ui): у кнопки закрытия sr-only текст "Close" по-английски внутри русского интерфейса. Задевает все шиты, где showCloseButton не выключен.
3) SheetFallback.vue (apps/web): во время загрузки сознательно передаёт aria-describedby="" — пустой атрибут вместо отсутствующего; тот же вид, что убран здесь из QuickActionSheet.
AlertDialogContent чист: во всех 8 вызовах есть AlertDialogDescription.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
QuickActionSheet теперь связывает описание с диалогом. Причина: reka-ui (DialogContentImpl) ставит aria-describedby = id своего описания и затем сливает переданные attrs поверх, а наш биндинг всегда передавал ключ — undefined с описанием затирал id, '' без описания давал пустой атрибут. Теперь с description ключ не передаётся и остаётся id reka, без description передаётся undefined (документированный в reka отказ): атрибута нет, предупреждения нет.

Коммит a311115 fix(ui): describe the quick-action sheet to screen readers — QuickActionSheet.vue (биндинг + комментарий) и два теста в packages/ui/test/quick-action.test.ts.

Проверка: оба теста падали до фикса по нужной причине (null / пустой атрибут); после — зелёные; мутации: ключ не передаётся никогда → тест без описания краснеет на console.warn от reka (позитивный контроль), undefined всегда → краснеет тест с описанием. bun run lint, typecheck, test по монорепо — exit 0 (ui 364, web 539, api 300, domain 132, contracts 52).

На будущее (комментарий в задаче, не чинил): ManualRateSheet и PeriodSheet оставляют висящий aria-describedby и вызывают предупреждение reka; у SheetContent sr-only «Close» по-английски; SheetFallback при загрузке передаёт пустой aria-describedby.
<!-- SECTION:FINAL_SUMMARY:END -->
