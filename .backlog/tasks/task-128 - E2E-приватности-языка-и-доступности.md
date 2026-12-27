---
id: TASK-128
title: E2E приватности, языка и доступности
status: To Do
assignee: []
created_date: '2026-12-27T12:30:29Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-114
  - TASK-123
  - TASK-124
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 126000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Подтвердить границы защиты в браузере, включая аутентификатор, фоновые вкладки и доступное дерево.

Спецификация §6.5–6.6. После принятия нового дизайна в затронутых экранах. Одна ветка task-128.

Общие файлы и возможные конфликты — apps/web/e2e/{privacy,device-lock}.spec.ts, apps/web/e2e/fixtures/**, apps/web/playwright.config.ts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Матрица §6 проверяет оба языка, даты, числа, клавиатуру, reduced motion и отсутствие WebGL. Скрытие во время перехода и ввода не оставляет значений в DOM, доступном дереве, заголовке и сцене.
- [ ] #2 Chromium с виртуальным аутентификатором проверяет успешный и отклонённый passkey, восстановление и отказ для другого аккаунта. WebKit проходит PIN и офлайн-перезапуск.
- [ ] #3 Проверены границы времени, замороженная вкладка, пропущенная блокировка, смена сессии и владельца, отсутствие старого кадра и уведомлений. Реальное устройство отмечено отдельно.

<!-- AC:END -->
