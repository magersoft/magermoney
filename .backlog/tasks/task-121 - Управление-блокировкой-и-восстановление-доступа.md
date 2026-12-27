---
id: TASK-121
title: Управление блокировкой и восстановление доступа
status: To Do
assignee: []
created_date: '2026-12-27T12:30:01Z'
updated_date: '2026-12-27T12:36:23Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-112
  - TASK-113
  - TASK-120
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 119000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Соединить проверенные методы с настройками, экраном открытия и обычным входом. До включения объяснить границы защиты локальных данных.

Спецификация §4. После принятия нового дизайна в затронутых экранах. Одна ветка task-121.

Общие файлы и возможные конфликты — apps/web/src/{app/App.vue,modules/auth/ui/SignInPage.vue,modules/profile/ui/SettingsPage.vue,modules/{auth,device-lock}/index.ts,locales/*.json}.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 С клавиатуры в RU и EN можно включить PIN, добавить и заменить passkey, заблокировать все вкладки, снять блокировку, изменить PIN и отключить защиту со свежим подтверждением.
- [ ] #2 При отказе, таймере, отсутствии сети, повреждённой записи и неподдерживаемом passkey показаны допустимые пути. Ошибка не открывает приложение. Экран не обещает шифрования.
- [ ] #3 Проверены смена PIN по passkey без входа, «Забыл PIN» через обычный вход с предупреждением до перехода, отмена и чужой владелец. После нового входа того же владельца старый замок снят, новый можно не ставить. Обычная разблокировка сохраняет черновик, повторный вход сохраняет очередь по ADR 0011.

<!-- AC:END -->
