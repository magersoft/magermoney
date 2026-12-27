---
id: TASK-116
title: Общий режим скрытия сумм и безопасное раскрытие
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T12:29:47Z'
updated_date: '2026-12-27T16:03:53Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-108
  - TASK-109
  - TASK-110
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 114000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
До обхода экранов нужен общий переключатель и единое поведение текста, поля, подтверждения и заголовка вкладки.

Спецификация §3. После принятия нового дизайна в затронутых экранах. Одна ветка task-116.

Общие файлы и возможные конфликты — apps/web/src/{app/AccountApp.vue,shared/layout/document-title.ts,modules/{profile/ui/SettingsPage,dashboard/ui/DashboardPage,rates/ui/MoneyText}.vue,locales/*.json}, packages/ui/src/components/amount-lockup/**.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Главная и настройки меняют одно состояние, не занимают второе действие панели и доступны с клавиатуры. Проверены обе локали в AppShell, холодный старт и вторая вкладка.
- [x] #2 Маска постоянна для разных знаков и длины. Тесты текста, атрибутов, доступных имён, заголовка, порталов и уходящего элемента не находят исходное значение.
- [x] #3 Скрытие при вводе убирает поле из DOM и блокирует финансовые действия. Отмена и временное раскрытие сохраняют черновик только в памяти. Повторное скрытие отзывает раскрытие.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. packages/ui: one bound source of 'amounts hidden' (hidden until bound). formatAmountLockup, the single way every amount is formatted, returns a constant mask; speech gets a localized label.
2. packages/ui: MoneyInput, PercentInput, QuickActionSheet, DonutChart, ProgressRule, StatTile and CategoryRow hide themselves. revealFirst() guards a financial action, AmountFigure stands in for a chart.
3. apps/web: RevealPrompt binds the source to shared/privacy and reveals in this tab only; the title ignores dynamic names; MoneyText drops a leaving amount at once.
4. AmountsToggle on Home and a switch in Settings share saveMask.
5. ESLint rules plus fixtures catch an amount printed past the formatter; a DOM scanner is the test helper for TASK-117-119.
6. e2e in Chromium and WebKit: cold start, second tab.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Mask lives in formatAmountLockup; shared/privacy stays the only state. Use: MoneyText/AmountLockup/shared/money for text, MoneyInput/PercentInput for fields, v-if="!amountsHidden()" for notes, revealFirst() before a financial action, AmountFigure around charts; example RecordBalanceSheet.vue. Lint: magermoney/no-raw-amount.
AC1: test/amounts-hidden.test.ts (RU and EN in AppShell), e2e/amounts-hidden.spec.ts in Chromium and WebKit (cold start, second window, keyboard).
AC2: packages/ui/test/amount-privacy.test.ts, amounts-hidden, MoneyText: identical hidden DOM for different signs and lengths, leak scan of text, attributes, fields, title, portals, leaving element.
AC3: amounts-hidden, RecordBalanceSheet.test.ts, second e2e scenario.
Results: web 1510, ui 705 tests passed; eslint, vue-tsc, boundaries-check (6), build clean; Playwright 7 of 7.
Not checked: a real iPhone, screen readers. Screens of TASK-117-119 are not walked. Awaiting independent review.

After review (task-143 merged, tip bcf338d): without a PIN only the device record and actions in open tabs hide amounts; session, network, token refresh and a failed check do not. The eye hides in the same frame and the save follows. Fields are untouched in the background unless amounts are hidden or a PIN is set. AlertDialogContent scrolls inside the screen. Home and Settings say when the hide is not saved on the device or when amounts are shown in this tab only.
Results: web 1710, ui 705 tests passed; eslint, vue-tsc, boundaries-check (6) and vite build clean; Playwright 22 of 22 in Chromium and WebKit, including a lapsed token offline where nobody hid amounts. Awaiting the same reviewer.

Round 3: a PIN set or changed in another tab closes a returning tab at once; owner change without a PIN has its test. After the relief design: ReliefStage, ReasonBars and MonthSteps ask amountsHidden() themselves (no masked prop); Home, account and closed month hide direction, colour, shares, order, notes and comment. Pressing the eye moves nothing at 320-1280 px. e2e/amounts-hidden.spec.ts watches from the first byte on Accounts, Home, account and closed month in Chromium and WebKit.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Amounts can be hidden from Home and Settings with one shared state. The mask lives in the one formatter, fields leave the page, a financial action asks to show amounts first. Without a PIN only a choice to hide hides; with a PIN the tab closes as before, now also when the PIN changed elsewhere. Home, the account screen and a closed month are complete in the new design: relief, reasons, direction, shares, notes. Checked: web Vitest 1841, ui 733, types, lint, 6 boundary rules, full Playwright 38 of 38 in Chromium and WebKit. Not checked: a real iPhone, VoiceOver and TalkBack. Left to TASK-117-119: the other screens and sheets.
<!-- SECTION:FINAL_SUMMARY:END -->
