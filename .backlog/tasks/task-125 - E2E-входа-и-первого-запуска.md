---
id: TASK-125
title: E2E входа и первого запуска
status: To Do
assignee: []
created_date: '2026-12-27T12:30:20Z'
updated_date: '2026-12-27T12:34:59Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-114
  - TASK-122
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 123000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Проверить реальный тестовый callback и жизненный цикл мастера на собранной PWA для новых и вернувшихся пользователей.

Спецификация §6.1. После принятия нового дизайна в затронутых экранах. Одна ветка task-125.

Общие файлы и возможные конфликты — apps/web/e2e/{smoke,first-use}.spec.ts, apps/web/e2e/fixtures/**.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Chromium проходит вход по тестовой ссылке с безопасным возвратом и отказ при неверном коде. Нет подмены сессии в этом сценарии.
- [ ] #2 Проверены все шаги, возврат, двойное нажатие, пропуск, повтор через настройки, перезагрузка до и после записи и отсутствие дубликатов.
- [ ] #3 Отдельные фикстуры существующего профиля, одного legacy Snapshot и только ручного курса при пустой дате обходят мастер. Проверены офлайн и поздний ответ.

<!-- AC:END -->
