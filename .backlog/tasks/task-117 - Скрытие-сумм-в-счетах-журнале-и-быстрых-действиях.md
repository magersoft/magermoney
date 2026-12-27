---
id: TASK-117
title: Скрытие сумм в счетах, журнале и быстрых действиях
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-27T12:29:50Z'
updated_date: '2026-12-27T16:07:24Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-116
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 115000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Проверить все пути записи и исправления Balance entry, Transfer и Inflow, включая историю, курсы, предпросмотр карточки и отказ сервера.

Спецификация §3. После принятия нового дизайна в затронутых экранах. Одна ветка task-117.

Общие файлы и возможные конфликты — apps/web/src/{app/QuickActions.vue,modules/{accounts,transfers,rates,unsaved}/ui/**,modules/income/ui/InflowSheet.vue,locales/\*.json}, packages/ui/src/components/quick-action/**.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 В обоих языках скрыты исходные и пересчитанные суммы, курсы, комиссии, подсказки, заметки и быстрые варианты. Полный номер карты не принимается. Остаются маска карты и код валюты.
- [ ] #2 Тесты открытого листа, исправления, удаления, повтора Unsaved write и клавиатуры подтверждают §3. Счётчик остаётся, содержимое не утекает в доступные имена и буфер обмена.
- [ ] #3 Ожидающие подтверждения операции не отменяются и не повторяются из-за скрытия. При раскрытии проверены прежние черновик и фокус.

<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Счета: список, строка, фильтр по сумме. 2. Форма счёта: заметка, остаток, сохранение, полный номер карты. 3. Перевод и список переводов. 4. InflowSheet. 5. Курсы и ручной курс. 6. Лист неотправленных. 7. Общий лист и быстрые варианты. 8. Наблюдатель e2e, поломки, проверки, отчёт.
<!-- SECTION:PLAN:END -->
