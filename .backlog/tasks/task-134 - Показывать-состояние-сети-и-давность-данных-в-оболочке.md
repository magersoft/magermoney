---
id: TASK-134
title: Показывать состояние сети и давность данных в оболочке
status: To Do
assignee: []
created_date: '2026-12-27T12:49:41Z'
labels:
  - redesign
  - после дизайна
milestone: m-3
dependencies:
  - TASK-132
  - TASK-115
references:
  - docs/design/ux-redesign-plan-2026-12.md
  - docs/design/direction.md
ordinal: 132000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Находки S-3. Различить доступный кэш и первое открытие без сети. Состояние сети не подменяет возраст курса.

После дизайна. Внешняя зависимость — принятое направление design-direction и доступная в базе реализация затронутых образцов. Ветка task-134. После изоляции кэша TASK-115, до TASK-120 и TASK-127. С TASK-116 развести изменения AccountApp по времени. Сохранить результат TASK-131.

Общие файлы и возможные конфликты — app/AccountApp.vue, shared/layout/{AppShell,ScreenNotice}, shared/query/screen-state.ts, modules/accounts/ui/AccountDetailPage, modules/unsaved/ui/UnsavedNotice, apps/web/src/locales/{ru,en}.json и тесты этих экранов.

Источник — ux-audit a95a1cc, docs/design/ux-audit-2026-12.md. Правила проверки и порядок с фазой 6 — в приложенной карте.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 S-3. Собрать PWA, загрузить данные и отключить сеть до первой записи. На каждом приватном экране видна постоянная отметка офлайна. Время последнего успешного получения подписано по локали, при неизвестном времени нет выдуманной даты.
- [ ] #2 Не открывавшийся ранее счёт без кэша объясняет отсутствие данных, без бесконечной загрузки. У ранее открытого счёта виден доступный снимок. Восстановление сети и повтор обновляют состояние.
- [ ] #3 Отметка не перекрывает Unsaved notice и не меняет порядок очереди. При смене владельца и на публичном экране нет сведений старого владельца. TASK-120 дополнительно проверяет скрытие под замком.

<!-- AC:END -->
