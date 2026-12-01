---
id: TASK-064
title: 'Удаление записи остатка: подтверждение перед удалением'
status: Done
assignee:
  - '@claude'
created_date: '2026-09-24T11:24:00Z'
updated_date: '2026-12-01T16:05:27Z'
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
- [x] #1 Нажатие «Удалить запись» открывает диалог подтверждения; без подтверждения запрос DELETE не уходит
- [x] #2 В диалоге сказано, что будет с остатком счёта (вернётся к предыдущей записи), тексты прогнаны через /humanize-text
- [x] #3 Подтверждение удаляет запись и закрывает шит; ошибки API (entry_not_latest, entry_not_manual и прочие) показываются как сейчас
- [x] #4 Тесты RecordBalanceSheet обновлены: отмена не удаляет, подтверждение удаляет
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Тесты сначала (test/RecordBalanceSheet.test.ts): первый тап открывает AlertDialog и не шлёт DELETE; «Отмена» закрывает диалог без DELETE, шит не закрывается; подтверждение шлёт DELETE и закрывает шит; тесты ошибок API (500, entry_not_latest, entry_not_manual) идут через подтверждение. RED по правильной причине (диалога нет).
2. RecordBalanceSheet.vue: как в ExpenseSheet — ref confirmDelete, кнопка открывает диалог, AlertDialog рядом с QuickActionSheet; AlertDialogAction вызывает del(); обработка ошибок не меняется. (Блокировку кнопки на время запроса не добавлял: без теста это лишний код, в ExpenseSheet её тоже нет.)
3. Строки accounts.balance.deleteTitle / deleteBody / cancel в ru.json и en.json через /humanize-text.
4. ux-patterns (Modal), /impeccable audit + detect, живая проверка Playwright на своём web :5179.
5. lint, typecheck, test по @magermoney/web; money-invariants не нужен (суммы, даты, запросы и записи не менялись); коммит через /git-commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Тесты: 3 новых (диалог открывается без DELETE; отмена — диалог закрыт, DELETE нет, шит открыт; подтверждение — DELETE /balances/:id и закрытие шита), 3 теста ошибок API переведены на путь через подтверждение. RED: новые падали на отсутствии диалога. Мутации после GREEN: кнопка снова удаляет сразу → падают тесты 1 и 2; Action без @click=del → падает тест подтверждения. Попутно: упавший тест не доходит до unmount, и его шит ломает следующие тесты файла (каскад) — существующая особенность файла, не чинил.
ux-patterns (Modal): review_code — 0 замечаний. Принято: role=alertdialog, фокус-ловушка, Escape, возврат фокуса, подпись через заголовок и описание (всё даёт reka-ui AlertDialog). Не принято «не вкладывать модалки»: бриф требует повторить ExpenseSheet, где AlertDialog открывается поверх QuickActionSheet так же.
Тексты (humanize-text, ru/en): «Удалить запись?» / «Остаток счёта вернётся к предыдущей записи. Отменить удаление не получится.» / «Отмена»; действие называется как кнопка — «Удалить запись».

Живая проверка (Playwright, Chromium 390×844, свой web :5179 → общий API :3000 через перехват с CORS-заголовками, тестовый пользователь task064-…@example.com удалён в конце): текст диалога «Удалить запись? | Остаток счёта вернётся к предыдущей записи. Отменить удаление не получится. | Отмена | Удалить запись»; при открытии фокус на «Отмена», внутри alertdialog; aria-labelledby/aria-describedby выставлены; после первого тапа DELETE: 0; Escape и «Отмена» — DELETE: 0; подтверждение — ровно один DELETE /balances/<id>, шит закрыт, строки записи нет, остаток по API вернулся к предыдущей записи (1000 из 1500). Скриншоты в светлой и тёмной теме — диалог читается.
impeccable: detect --changed → []; audit — A11y 4 (role, подписи, фокус, Escape от reka), Performance 4, Theming 4 (токены дизайн-системы, тёмная тема ок), Responsive 4 (max-w-xs по центру, кнопки ≥44px), Integrity 4 (тот же AlertDialog, что в ExpenseSheet/AssetPage) — 20/20 для добавленного диалога. Найденный дефект общего шита (невидим после «Отмена») — в комментарии, вне скоупа.
Гейты: bunx turbo run lint typecheck test --filter=@magermoney/web --force → Tasks 4 successful; Test Files 83 passed, Tests 440 passed. Коммит 5478cbf.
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
«Удалить запись» в шите «Изменить запись» больше не удаляет с первого тапа: открывается AlertDialog, как при удалении расхода, — «Удалить запись?» и объяснение, что остаток счёта вернётся к предыдущей записи и отменить удаление не получится. DELETE уходит только из кнопки диалога; ошибки API (entry_not_latest, entry_not_manual, прочие) по-прежнему показываются тостом.

Изменения: RecordBalanceSheet.vue (диалог по образцу ExpenseSheet), строки accounts.balance.deleteTitle/deleteBody/cancel в ru/en (через /humanize-text), тесты RecordBalanceSheet: +3 (первый тап не удаляет, отмена не удаляет, подтверждение удаляет и закрывает), 3 теста ошибок переведены на путь через подтверждение; мутации «кнопка удаляет сразу» и «подтверждение не удаляет» ловятся.

Проверка: lint/typecheck/test по @magermoney/web зелёные (83 файла, 440 тестов); живая проверка в Chromium 390×844 подтвердила все критерии, остаток по API откатился к предыдущей записи.

Риск / follow-up (комментарий в задаче): после «Отмена» общий QuickActionSheet остаётся открытым, но невидимым (opacity 0) — то же самое уже происходит в ExpenseSheet. Причина в связке reka-ui + motion-v в packages/ui; чинить отдельной задачей.
<!-- SECTION:FINAL_SUMMARY:END -->
