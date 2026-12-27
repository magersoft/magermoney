---
id: TASK-114
title: Изолированные e2e для собранной PWA
status: To Do
assignee: []
created_date: '2026-12-27T12:28:25Z'
updated_date: '2026-12-27T12:34:59Z'
labels:
  - phase-6
  - before-design
milestone: m-2
dependencies: []
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 112000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Два сценария подставляют готовую сессию. Общая тестовая среда требует строгой изоляции пользователей, серверов и артефактов.

Спецификация §6. Можно до редизайна. Одна ветка task-114.

Общие файлы и возможные конфликты — apps/web/{playwright.config.ts,e2e/**,package.json}, .github/workflows/ci.yml, bun.lock.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Удаление по поиску общего префикса исключено. Каждый запуск использует собственные идентификаторы и finally. При ошибке чужая контрольная запись остаётся.
- [ ] #2 На собранной PWA запускаются основной Chromium на ширине телефона и один сценарий WebKit из TASK-128. Проверяются явный URL, фактический адрес API и тестовый Auth. Неизвестная среда отклоняется до записи.
- [ ] #3 Есть общие фикстуры для локального callback по ссылке, двух вкладок и офлайна. Секреты и значения не попадают в вывод и вложения даже при падении. Существующие smoke и Month close проходят.

<!-- AC:END -->
