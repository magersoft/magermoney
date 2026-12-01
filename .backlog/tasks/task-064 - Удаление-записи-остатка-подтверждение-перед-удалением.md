---
id: TASK-064
title: 'Удаление записи остатка: подтверждение перед удалением'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-24T11:24:00Z'
updated_date: '2026-12-01T16:02:58Z'
labels:
  - frontend
  - ux
dependencies: []
references:
  - apps/web/src/modules/accounts/ui/RecordBalanceSheet.vue
ordinal: 62000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
В шите «Изменить запись» (`apps/web/src/modules/accounts/ui/RecordBalanceSheet.vue`, режим редактирования последней ручной записи) кнопка «Удалить запись» удаляет сразу, без вопроса. Соседние формы так не делают: удаление расхода в ExpenseSheet идёт через AlertDialog с заголовком и объяснением. Удалённую запись остатка не вернуть, а остаток счёта после этого откатывается к предыдущей записи — случайный тап меняет капитал. Замечено при передизайне в TASK-062.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Нажатие «Удалить запись» открывает диалог подтверждения; без подтверждения запрос DELETE не уходит
- [ ] #2 В диалоге сказано, что будет с остатком счёта (вернётся к предыдущей записи), тексты прогнаны через /humanize-text
- [ ] #3 Подтверждение удаляет запись и закрывает шит; ошибки API (entry_not_latest, entry_not_manual и прочие) показываются как сейчас
- [ ] #4 Тесты RecordBalanceSheet обновлены: отмена не удаляет, подтверждение удаляет
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Тесты сначала (test/RecordBalanceSheet.test.ts): клик «Удалить запись» открывает AlertDialog и не шлёт DELETE; «Отмена» закрывает диалог без DELETE и оставляет шит открытым; подтверждение шлёт DELETE и закрывает шит; существующие тесты ошибок (500, entry_not_latest, entry_not_manual) переводятся на путь через подтверждение. Убедиться, что новые тесты падают по правильной причине (нет диалога).
2. RecordBalanceSheet.vue: как в ExpenseSheet — ref confirmDelete, кнопка открывает диалог, AlertDialog (заголовок + объяснение, Cancel/Action) рядом с QuickActionSheet; Action вызывает del(); обработка ошибок не меняется. Кнопка удаления блокируется, пока запрос идёт (isPending из useDeleteBalance).
3. Строки accounts.balance.deleteTitle / deleteBody / cancel в ru.json и en.json, текст через /humanize-text: остаток вернётся к предыдущей записи, удаление не отменить.
4. ux-patterns MCP (confirmation dialog) + /impeccable аудит затронутого UI, живая проверка на своём порту 5179, если поднимется.
5. lint, typecheck, test по apps/web; money-invariants не нужен (суммы/даты/запросы не трогаются — только UI-подтверждение), коммит через /git-commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Тесты: 3 новых (диалог открывается без DELETE; отмена — диалог закрыт, DELETE нет, шит открыт; подтверждение — DELETE /balances/:id и закрытие шита), 3 теста ошибок API переведены на путь через подтверждение. RED: новые падали на отсутствии диалога. Мутации после GREEN: кнопка снова удаляет сразу → падают тесты 1 и 2; Action без @click=del → падает тест подтверждения. Попутно: упавший тест не доходит до unmount, и его шит ломает следующие тесты файла (каскад) — существующая особенность файла, не чинил.
ux-patterns (Modal): review_code — 0 замечаний. Принято: role=alertdialog, фокус-ловушка, Escape, возврат фокуса, подпись через заголовок и описание (всё даёт reka-ui AlertDialog). Не принято «не вкладывать модалки»: бриф требует повторить ExpenseSheet, где AlertDialog открывается поверх QuickActionSheet так же.
Тексты (humanize-text, ru/en): «Удалить запись?» / «Остаток счёта вернётся к предыдущей записи. Отменить удаление не получится.» / «Отмена»; действие называется как кнопка — «Удалить запись».
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-01T16:02:58Z

---

Вне скоупа, найдено при живой проверке (Playwright, 390×844, свой web на 5179): после «Отмена» в диалоге подтверждения шит остаётся открытым, но невидимым — opacity 0, translateY(24px), экран затемнён и заблокирован; выход только Escape или тап по затемнению. Ровно так же ведёт себя удаление расхода в ExpenseSheet, то есть дефект общий для связки QuickActionSheet + AlertDialog, не этой задачи.
Причина (проверено по inline-стилю шита): reka-ui при открытии вложенной модалки ставит слою шита pointer-events: none, при закрытии — auto; перерисовка заново накладывает стартовый стиль motion-v (sheetUp.initial: opacity 0, translateY 24px), а анимация повторно не запускается. Стиль: до — «opacity: 1; transform: translateY(0px); pointer-events: auto», в диалоге — «opacity: 0; transform: translateY(24px); pointer-events: none», после отмены — «opacity: 0; transform: translateY(24px); pointer-events: auto».
Чинить в packages/ui/src/components/quick-action/QuickActionSheet.vue (например, вход шита CSS-анимацией по data-state, как у AlertDialogContent, или Motion не через as-child на DialogContent) — отдельной задачей с тестом, потому что меняется общий компонент и ExpenseSheet. Компонентные тесты в jsdom этого не ловят.

---
<!-- COMMENTS:END -->
