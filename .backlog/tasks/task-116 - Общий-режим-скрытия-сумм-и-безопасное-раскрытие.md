---
id: TASK-116
title: Общий режим скрытия сумм и безопасное раскрытие
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-27T12:29:47Z'
updated_date: '2026-12-27T14:37:37Z'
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

- [ ] #1 Главная и настройки меняют одно состояние, не занимают второе действие панели и доступны с клавиатуры. Проверены обе локали в AppShell, холодный старт и вторая вкладка.
- [ ] #2 Маска постоянна для разных знаков и длины. Тесты текста, атрибутов, доступных имён, заголовка, порталов и уходящего элемента не находят исходное значение.
- [ ] #3 Скрытие при вводе убирает поле из DOM и блокирует финансовые действия. Отмена и временное раскрытие сохраняют черновик только в памяти. Повторное скрытие отзывает раскрытие.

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
