---
id: TASK-126
title: E2E журнала, плана и итогов
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T12:30:23Z'
updated_date: '2026-12-28T04:03:00Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-114
  - TASK-117
  - TASK-118
  - TASK-119
  - TASK-122
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 124000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
После изменения экранов доказать, что журнал и расчёты продолжают совпадать с независимо подготовленными ожиданиями.

Спецификация §6.2–6.3. После принятия нового дизайна в затронутых экранах. Одна ветка task-126.

Общие файлы и возможные конфликты — apps/web/e2e/{journal,plan,month-close}.spec.ts, apps/web/e2e/fixtures/**.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Chromium проходит создание и исправление Balance entry, межвалютный Transfer, зачисление Inflow и ограничения на изменение старых записей. Смена Display currency и отсутствие Rate проверены после reload.
- [x] #2 Проверены Expense, Budget, Goal с источником средств и Asset. План и капитал сверены с независимым расчётом без float для денег.
- [x] #3 Ручное закрытие, повтор с комментарием, исключение Asset из Snapshot и ограничения истории проверены на главной и в Итогах. Прежний сценарий Month close сохранён.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Ревизия: каждая часть критерия → тест → порча кода. 2. Дописать только то, чего нет. 3. Время полного e2e, ускорение без потери сценариев. 4. Прогоны ×5, полный e2e, отчёт.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Ветка task-125. Новое: e2e/money-journey.spec.ts:84 и :167, все суммы пересчитаны отдельно через Decimal. month-close.spec.ts не менялся. Порча: правка старой записи, правка старого перевода (снимаются обе серверные проверки), Бюджеты вне Плана, годовой Расход на 11 месяцев роняют тесты.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Сценарии money-journey сверяют капитал, План, Цель и закрытие месяца с отдельным расчётом через Decimal. Проверено на слиянии с main 1ac40259: lint, границы и типы чисто, Vitest 6013 из 6013, обновление PWA 3 из 3, полный e2e 517 из 517. Независимое ревью: сливать.
<!-- SECTION:FINAL_SUMMARY:END -->
