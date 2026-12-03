---
id: TASK-082
title: 'Офлайн: две открытые вкладки затирают друг другу сохранённый кэш'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T19:36:07Z'
updated_date: '2026-12-03T20:12:42Z'
labels:
  - web
  - offline
dependencies:
  - TASK-078
references:
  - docs/adr/0009-parked-writes-cross-a-release.md
priority: low
type: bug
ordinal: 80000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-075. Все вкладки пишут одну копию кэша в IndexedDB, и побеждает та, что записала последней. Отметка владельца (ADR 0011) хранится вместе с данными и с ними не расходится, но запись, отложенная в одной вкладке, может пропасть, если другая вкладка сохранит свой кэш позже. На телефоне PWA обычно открыта одна, на компьютере вкладок бывает несколько.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Запись, отложенная без связи в одной вкладке, не пропадает из-за сохранения кэша в другой
- [ ] #2 Тест воспроизводит две вкладки с отложенными записями
<!-- AC:END -->
