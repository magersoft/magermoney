---
id: TASK-073
title: 'Шиты: крестик закрытия меньше 44px'
status: Done
assignee:
  - '@claude'
created_date: '2026-12-03T15:26:03Z'
updated_date: '2026-12-03T15:39:43Z'
labels:
  - ui
  - a11y
dependencies: []
references:
  - packages/ui/src/components/sheet/SheetContent.vue
type: bug
ordinal: 71000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-071. Крестик в packages/ui SheetContent.vue — 28px (size-7), а docs/design/direction.md требует минимум 44px на касание; у QuickActionSheet и SheetFallback крестики уже 44px. Касается семи шитов приложения: по маленькой цели на телефоне легко промахнуться.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Зона касания крестика SheetContent не меньше 44×44px, видимая иконка может остаться прежнего размера
- [x] #2 Крестики всех шитов выглядят и ведут себя одинаково
- [x] #3 Тест проверяет размер зоны касания
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. RED (packages/ui/test/sheet-content.test.ts): крестик SheetContent даёт цель 44px (size-11) и иконку size-5 с aria-hidden; «лицо» крестика (классы без позиционных) совпадает с крестиком QuickActionSheet. Плюс в apps/web/test/sheet-a11y.test.ts: крестик SheetFallback совпадает с крестиком шита на SheetContent (PeriodSheet). Убедиться, что падают из-за size-7/ghost-кнопки, а не из-за опечатки.
2. Живой RED: на 390x844 замерить getBoundingClientRect крестика и заголовков всех семи шитов с :close-label (MarkField, ManualRate, LinkAccount, AccountsFilter, Avatar, Period, Valuation) до правки — ожидается 28x28.
3. GREEN: в SheetContent.vue заменить Button ghost icon-sm на button с теми же классами, что у QuickActionSheet/SheetFallback (size-11, rounded-full, muted -> ink, hover surface-sunken, outline-фокус, XIcon size-5 aria-hidden), absolute top-3 right-2 — те же 12px/8px от угла панели, что у образцов. DialogClose и sr-only имя остаются.
4. Живой GREEN: те же замеры — крестик 44x44, заголовки не сдвинулись (координаты до/после совпадают), крестик не наезжает на заголовок; скриншоты.
5. ux-patterns MCP (touch target / close button), /impeccable аудит, lint + typecheck + test, money-invariants не нужен (нет сумм/дат/запросов).
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
RED: sheet-content.test.ts — «gives its cross a 44px target» падал на expected [...] to include 'size-11' (была ghost-кнопка size-7); «wears the same cross as the quick-action sheet» и в apps/web sheet-a11y.test.ts «wears the same cross as every other sheet» падали на разнице классов (11 против 36 у ghost-кнопки; иконка без size-5). Мутация (hover:bg-surface-sunken -> hover:bg-muted в SheetContent) роняет оба «лицевых» теста — расхождение ловится.
GREEN: SheetContent рисует крестик как QuickActionSheet/SheetFallback: button size-11 rounded-full, XIcon size-5 aria-hidden, muted -> ink, hover surface-sunken, outline-фокус; absolute top-3 right-2. DialogClose и sr-only имя оставлены. Импорт Button убран.
Живой замер, Playwright 390x844 (innerWidth из страницы = 390), свой web :5178 + API :3073, пользователь task073-sheets@example.com. До: все семь шитов (MarkField, ManualRate, LinkAccount, AccountsFilter, Avatar, Period, Valuation) — крестик 28x28, иконка 16x16, top 13 / right 12. После: 44x44, иконка 20x20, top 13 / right 8, скругление и цвет как у QuickActionSheet (у него 44x44, 20x20, top 12 / right 8: лишний 1px у SheetContent — его border-t). Координаты и размеры текста заголовков до/после совпадают у всех семи. Между заголовком и крестиком больше 200px. Хит-тест центра и четырёх краёв круга попадает в крестик. Тап по краю (20px от центра, вне старых 28px) закрывает шит, фокус возвращается на триггер; с клавиатуры видно кольцо 2px solid, Enter закрывает.
ux-patterns: pattern_advisor -> modal; get_pattern(modal, Accessibility) — Escape закрывает, Tab заперт внутри, Enter/Space активирует, фокус возвращается на триггер: всё это даёт reka, правка не трогает, возврат фокуса и Enter проверены вживую. check_accessibility и review_code по разметке крестика замечаний не дали. Взял из этого: имя крестика оставлено sr-only текстом (как было), иконка aria-hidden, type=button.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-03T15:37:33Z

---

Вне критериев TASK-073, не чинил:
1) В четырёх шитах на SheetHeader (ManualRateSheet, LinkAccountSheet, PeriodSheet, ValuationSheet) строка заголовка ниже центра крестика: центр заголовка 48px от верха панели, центр крестика 35px (до правки было 27px, так что разрыв уменьшился с 21 до 13px). Причина — свой p-4 у SheetHeader поверх gap-4 панели; у QuickActionSheet, AvatarSheet, AccountsFilterSheet и MarkField заголовок на 31–32px. Чинить нужно в шапках этих шитов, а заголовки по условию задачи двигать было нельзя.
2) Крестик SheetContent на 1px ниже, чем у QuickActionSheet (13 против 12px): у нижней панели SheetContent есть border-t. На глаз не видно.
3) Порядок Tab отличается: в QuickActionSheet крестик стоит в шапке и идёт первым, в шитах на SheetContent он последний в DOM. Так было и раньше.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Крестик SheetContent (packages/ui) был ghost-кнопкой 28×28 с иконкой 16px, меньше минимума 44px из docs/design/direction.md. Теперь это тот же крестик, что у QuickActionSheet и SheetFallback: круглая цель 44×44, иконка 20px, те же цвета, hover и кольцо фокуса, 12px от верха и 8px от правого края панели. DialogClose и имя для скринридера (sr-only, closeLabel) не менялись.

Тесты: packages/ui/test/sheet-content.test.ts — «gives its cross a 44px target» и «wears the same cross as the quick-action sheet»; apps/web/test/sheet-a11y.test.ts — «wears the same cross as every other sheet» (SheetFallback против шита на SheetContent). До правки все три падали по нужной причине. Мутация hover-цвета роняет оба теста на «лицо» крестика.

Живая проверка: Playwright, 390×844 (ширину сообщила сама страница), все семь шитов с :close-label. До правки крестик 28×28, после 44×44, иконка 20×20. Положение и размер заголовков до и после совпадают. Тап по краю 44px-зоны закрывает шит, фокус возвращается на триггер; кольцо фокуса с клавиатуры видно, Enter закрывает. Контраст иконки 4.83:1 в светлой теме и 4.73:1 в тёмной. lint, typecheck и test по монорепо зелёные (ui 395, web 618 тестов).

Не чинил, записал в комментарии: в четырёх шитах на SheetHeader строка заголовка на 13px ниже центра крестика (раньше было 21px); у SheetContent крестик на 1px ниже из-за border-t; порядок Tab отличается от QuickActionSheet.
<!-- SECTION:FINAL_SUMMARY:END -->
