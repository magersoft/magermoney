---
id: TASK-111
title: PIN работает без сети и ограничивает повторные попытки
status: In Progress
assignee: []
created_date: '2026-12-27T12:28:18Z'
updated_date: '2026-12-27T13:17:14Z'
labels:
  - phase-6
  - before-design
milestone: m-2
dependencies:
  - TASK-110
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 109000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нужен способ открыть PWA без провайдера ключей. Использовать согласованный контракт локального состояния и стандартные средства проверки.

Спецификация §4.1–4.2. Можно до редизайна. Одна ветка task-111.

Общие файлы и возможные конфликты — apps/web/src/shared/privacy/**, apps/web/src/modules/device-lock/index.ts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Проверены двойной ввод шести цифр с ведущим нулём, неверная длина, несовпадение, отсутствие исходного PIN в хранилище и отказ при недоступном Web Crypto.
- [ ] #2 Проверены офлайн-ввод, версия, соль, стоимость проверки и единая для вкладок пауза на 30 секунд после каждых пяти ошибок. Перезагрузка не сбрасывает паузу, успешная проверка обнуляет счётчик.
- [ ] #3 Изменение и отключение требуют свежего подтверждения. Сбой записи оставляет работающий прежний метод. Успех отзывает старые разрешения.

<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Проверить контракт модуля device-lock через тесты установки, общей паузы и смены привязки. Прогнать офлайн в Chromium и WebKit, замерить проверку при замедлении CPU и записать решения в ADR 0024.
<!-- SECTION:PLAN:END -->
