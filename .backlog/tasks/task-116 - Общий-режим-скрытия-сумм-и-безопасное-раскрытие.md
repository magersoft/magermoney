---
id: TASK-116
title: Общий режим скрытия сумм и безопасное раскрытие
status: To Do
assignee: []
created_date: '2026-12-27T12:29:47Z'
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
