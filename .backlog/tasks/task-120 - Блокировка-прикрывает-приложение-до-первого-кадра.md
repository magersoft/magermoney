---
id: TASK-120
title: Блокировка прикрывает приложение до первого кадра
status: To Do
assignee: []
created_date: '2026-12-27T12:29:58Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-110
  - TASK-115
  - TASK-116
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 118000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Защита должна охватывать маршрут, глобальные уведомления и порталы. Проверяется с тестовым способом открытия. Реальные методы подключаются в отдельной задаче.

Спецификация §4.3–4.4. После принятия нового дизайна в затронутых экранах. Одна ветка task-120.

Общие файлы и возможные конфликты — apps/web/src/{app/{App.vue,AccountApp.vue,follow-session.ts,main.ts},modules/auth/infrastructure/session-store.ts,shared/layout/{screen-focus,document-title}.ts,locales/*.json}.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Тест до первого кадра и при возврате страницы проверяет отсутствие приватного DOM, фокуса, заголовка, тостов, порталов и кадров WebGL. Новый вход того же владельца отзывает доступ, обновление токена его сохраняет.
- [ ] #2 Границы таймеров, ручная блокировка, пропущенное событие, поздний результат и тёплый черновик проверены. Утрата сессии и прямое переключение соблюдают разные правила ADR 0015 и 0017.
- [ ] #3 До разблокировки недоступна настройка первого запуска. Синхронизация, права отправителя, сохранение очереди, предупреждение при выходе и возврат после входа проверены с ADR 0011–0018.

<!-- AC:END -->
