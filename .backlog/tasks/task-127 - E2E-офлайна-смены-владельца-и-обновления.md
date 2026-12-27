---
id: TASK-127
title: E2E офлайна, смены владельца и обновления
status: To Do
assignee: []
created_date: '2026-12-27T12:30:26Z'
updated_date: '2026-12-27T12:34:59Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-114
  - TASK-115
  - TASK-120
  - TASK-122
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 125000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Проверить политику очереди через настоящий service worker и две версии приложения после устранения риска TASK-106.

Спецификация §6.4. После принятия нового дизайна в затронутых экранах. Одна ветка task-127.

Общие файлы и возможные конфликты — apps/web/e2e/{offline,upgrade}.spec.ts, apps/web/e2e/fixtures/**, apps/web/playwright.config.ts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 В собранной PWA в Chromium проверены офлайн-перезапуск, отказ online-only и сохранение зарегистрированной записи. Две вкладки дают ровно один результат после восстановления сети.
- [ ] #2 Воспроизведены отказ и исправление Unsaved write, истечение, возврат, отмена выхода и запоздалый ответ при замене владельца. В офлайне B не видит A.
- [ ] #3 Обновление в момент отправки не теряет запись или черновик. Отдельно проверен отказ после закрытия исходной вкладки без отката на снимок прошлой версии.

<!-- AC:END -->
