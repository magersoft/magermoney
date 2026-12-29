---
id: TASK-199
title: Причина ошибки чтения кэша
status: In Progress
assignee: []
created_date: '2026-12-29T15:43:00Z'
labels:
  - web
  - offline
dependencies: []
references:
  - docs/adr/0021-updates-wait-for-open-tabs.md
  - docs/adr/0032-errors-are-told-by-an-allow-list.md
priority: high
type: bug
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Если запуск остановился на чтении хранилища, по отчёту нужно отличать отказ браузера от ожидания базы или очереди. Никаких данных из снимка, сообщений браузера или произвольных имён в отчёте.

<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Воспроизвести отказ хранилища в двух движках и проверить восстановление после сбоя.
- [ ] #2 В отчёте видно только разрешённое имя причины. Обычная отмена запроса не попадает в отчёт.
- [ ] #3 После разового сбоя чтение повторяется с новым соединением. Окончательный отказ не затирает снимок и очередь.

<!-- AC:END -->
