---
id: TASK-080
title: 'Диалоги подтверждения: кнопки ниже 44 px на телефоне'
status: Done
assignee:
  - '@claude'
created_date: '2026-12-03T19:36:02Z'
updated_date: '2026-12-03T19:48:04Z'
labels:
  - ui
  - a11y
dependencies: []
references:
  - packages/ui/src/components/ui/alert-dialog
priority: medium
type: bug
ordinal: 78000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-075. Кнопки AlertDialog в packages/ui по умолчанию 31 px в высоту на телефоне, и так во всех диалогах подтверждения приложения: удаление записи остатка, удаление целей и активов, выход с неотправленными записями. WCAG 2.5.8 (AA, 24 px) это проходит, но в приложении принят размер касания 44 px (TASK-073 так же увеличила крестик шитов).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Кнопки действия и отмены во всех AlertDialog приложения на телефоне не ниже 44 px
- [x] #2 Вид диалогов на широком экране не меняется без причины
- [x] #3 Тест фиксирует размер касания кнопок AlertDialog
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Причина: правило касаний в packages/ui/src/styles/index.css (@media pointer: coarse → min-height 2.75rem) ловит только [data-slot=button]; AlertDialogAction/Cancel рисуют buttonVariants с data-slot alert-dialog-action/-cancel, поэтому остаются h-8.
2. TDD: новый packages/ui/test/alert-dialog.test.ts — открыть AlertDialog с Action и Cancel; ждать pointer-coarse:min-h-11 на обеих кнопках при любом size, и что под мышью высота кнопки прежняя (никакого безусловного min-h/h сверх варианта). Убедиться, что тест красный из-за отсутствия класса.
3. Правка: в AlertDialogAction.vue и AlertDialogCancel.vue класс pointer-coarse:min-h-11 вместо пустой строки в cn() — тот же приём, что SegmentedControl/CurrencySwitch (utility-слой побеждает base, на мыши вид прежний).
4. Пройти все 9 диалогов в apps/web (AccountDetail, RecordBalance, Expense, IncomeSource, Budget×2, Goal, Asset, Settings sign-out): никто не передаёт class, который перебьёт размер.
5. Живая проверка в своём Playwright на порту 5182: высота кнопок 44 px при pointer: coarse и 32 px при мыши на широком экране.
6. ux-patterns (pattern_advisor/get_pattern/check_accessibility/review_code) по диалогу подтверждения, /impeccable аудит, lint/typecheck/test, /git-commit, финализация.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Причина: правило касаний в styles/index.css (@media pointer: coarse, min-height 2.75rem) ловит только [data-slot=button]; AlertDialogAction/Cancel рисуют buttonVariants под своими data-slot, поэтому оставались h-8.
RED: packages/ui/test/alert-dialog.test.ts — 10 тестов «44 px под пальцем» (Action и Cancel × размеры unset/xs/sm/default/lg) красные из-за отсутствия pointer-coarse:min-h-11; 10 тестов «под мышью высота прежняя» зелёные как страж критерия #2. RED в браузере: стенд с CSS приложения (Vite :5182, Playwright, iPhone 13, pointer: coarse) — обе кнопки 32 px.
GREEN: pointer-coarse:min-h-11 в cn() AlertDialogAction и AlertDialogCancel (тот же приём, что SegmentedControl/CurrencySwitch: utility-слой, мышь не задевает). Тест 20/20; в браузере телефон 288×44 у обеих кнопок, широкий экран 1280×800 без касания — кнопки 32 px, диалог 384×145, как до правки.
Мутации по одной цели: убрать класс у Action → 5 красных только у Action; у Cancel → 5 только у Cancel; безусловный min-h-11 у Action → 10 красных (страж мыши срабатывает); безусловный h-11 у Cancel → 5 красных. Файлы восстановлены байт в байт (cmp).

ux-patterns: pattern_advisor → Modal; get_pattern(modal: Best Practices, Accessibility, Anti-Patterns) — кнопки в подвале, явные «подтвердить» и «отменить», ловушка фокуса, Escape, возврат фокуса. На стенде фокус при открытии встаёт на «Отмену» — безопасный выбор для удаления; раскладка подвала не менялась, поэтому принимать из паттерна было нечего. review_code по AlertDialogAction и использованию в GoalPage — 0 замечаний. check_accessibility по отрендеренной разметке — одно срабатывание «нет role=dialog»: ложное, у диалога role=alertdialog (APG для подтверждений, подвид dialog); остальная страница у reka закрыта aria-hidden, отдельного aria-modal в разметке нет — не трогал, вне задачи. Между кнопками на телефоне 8 px, обе 288×44.

/impeccable audit (стенд с CSS приложения; телефон iPhone 13 и 1280×800; светлая и тёмная темы; default и destructive): 18/20. Касание: телефон 288×44 у обеих кнопок, проба elementFromPoint по центру и серединам краёв 5/5 (калибровка на заголовке 5/5); мышь 78×32 и 75×32, диалог 384×145 как до правки; переполнения нет. Детектор impeccable по изменённым файлам пуст, контрольный .vue с заведомой проблемой ловится. Находки цвета до задачи — в комментарии. Отчёт: .impeccable/audit/ (вне git). Временный стенд apps/web/task080-harness удалён, Vite на 5182 остановлен.

Все использования в apps/web: 8 файлов, 9 диалогов, 18 кнопок AlertDialogAction/AlertDialogCancel (AccountDetailPage, RecordBalanceSheet, ExpenseSheet, IncomeSourcePage, BudgetFormPage ×2, GoalPage, AssetPage, SettingsPage). Ни одна не передаёт class или size, все берут компонент из @magermoney/ui как есть, поэтому правка доходит до каждой. Структура везде одна (Header + Footer: Cancel, Action default или destructive), стенд воспроизводил её в обоих вариантах.
Проверки перед коммитом: bun run lint — exit 0 (5/5); bun run typecheck — exit 0 (5/5); bun run test — exit 0 (ui 415, web 748, api 300, domain 132, contracts 52). Коммит b90382a. money-invariants и migration-reviewer не нужны: нет сумм, дат, user-запросов, записей и миграций. /frontend-design, /animate, /humanize-text, /vue-ddd-architecture не применимы: нет новой разметки, движения, текста интерфейса и структурных правок в apps/web.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-03T19:45:31Z

---

Вне скоупа, не чинил (нашёл при аудите /impeccable, цвета кнопок задача не трогала):
1) Текст destructive-варианта кнопки (buttonVariants, packages/ui/src/components/ui/button/index.ts: text-destructive на bg-destructive/10 поверх подвала bg-muted/50) — 3,99:1 в светлой теме и 3,28:1 в тёмной, при 14 px/500 нужно 4,5:1 (WCAG 1.4.3 AA). Касается «Удалить» в GoalPage, AssetPage и «Выйти» в SettingsPage. Замер двумя способами: композиция вычисленных цветов на canvas и пиксель снимка Chromium при отключённых переходах.
2) Кольцо фокуса того же варианта — focus-visible:ring-destructive/20 (в тёмной /40) поверх розовой заливки, на снимке еле заметно.
3) Основной вариант (bg-primary, белый текст) — 4,499:1, ровно на пороге 4,5:1 в обеих темах.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Кнопки «подтвердить» и «отменить» во всех диалогах подтверждения теперь 44 px под пальцем. Под мышью на широком экране всё как было.

Причина: AlertDialogAction и AlertDialogCancel рисуют классы кнопки под своими data-slot, а правило касаний дизайн-системы (styles/index.css, pointer: coarse) ловит только [data-slot=button], поэтому на телефоне обе кнопки оставались 32 px. В оба компонента добавлен pointer-coarse:min-h-11, как у SegmentedControl и CurrencySwitch. apps/web не менялся: все 9 диалогов (18 кнопок) берут компонент как есть, без class и size.

Проверка: новый packages/ui/test/alert-dialog.test.ts (20 тестов: обе кнопки × 5 размеров, «44 px под пальцем» и «под мышью высота прежняя») был красным до правки и стал зелёным; 4 мутации по одной цели все пойманы. В Chromium с CSS приложения (Playwright, временный стенд на :5182, API на 3000 не был поднят): телефон 288×44 у обеих кнопок, проба касания 5/5; 1280×800 под мышью — 32 px и диалог 384×145 как до правки. lint, typecheck, test по монорепо зелёные. ux-patterns и /impeccable audit (18/20) пройдены.

Вне задачи (в комментарии): контраст текста destructive-кнопки 3,99:1 в светлой и 3,28:1 в тёмной теме (WCAG 1.4.3), бледное кольцо фокуса у неё же, основной вариант 4,499:1 на пороге.
<!-- SECTION:FINAL_SUMMARY:END -->
