---
id: TASK-115
title: Приватные ответы API не попадают в общий кэш PWA
status: In Progress
assignee: []
created_date: '2026-12-27T12:29:44Z'
labels:
  - phase-6
  - before-design
milestone: m-2
dependencies:
  - TASK-106
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 113000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Удаление общей корзины api может не сработать или опередить последний ответ. Обновление контролирующего worker нужно согласовать с TASK-106.

Спецификация §4.4. Можно до редизайна. Одна ветка task-115.

Общие файлы и возможные конфликты — apps/web/vite.config.ts, apps/web/src/{app/main.ts,shared/cache/client-caches.ts}, apps/web/test/_cache_.test.ts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 В собранной PWA приватные ответы никогда не читаются из общей корзины, в том числе пока страницей управляет предыдущая версия. Публичная оболочка доступна офлайн.
- [ ] #2 Проверен отказ удаления кэша и ответ A после смены на B. Повторный запуск B без сети показывает только доступные ему данные или состояние отсутствия данных.
- [ ] #3 Тесты ADR 0009–0018 и TASK-106 подтверждают сохранность очереди, её владельца и однократность эффекта. Политика приватных ответов документирована.

<!-- AC:END -->
