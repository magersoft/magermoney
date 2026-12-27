---
id: TASK-112
title: Локальный passkey подтверждает присутствие владельца
status: In Progress
assignee: []
created_date: '2026-12-27T12:28:20Z'
updated_date: '2026-12-27T14:02:00Z'
labels:
  - phase-6
  - before-design
milestone: m-2
dependencies:
  - TASK-111
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 110000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Дополнительный способ открыть именно этот экземпляр PWA. Учётные данные Supabase и права API остаются прежними.

Спецификация §4.2. Можно до редизайна. Одна ветка task-112.

Общие файлы и возможные конфликты — apps/web/src/modules/device-lock/index.ts, apps/web/package.json, bun.lock.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Проверены регистрация с подтверждённым PIN, пробное открытие, замена и удаление. До успешной проверки привязка не меняется. Закрытый ключ не покидает аутентификатор.
- [ ] #2 Тесты отклоняют повтор, чужой origin, RP, владельца или credential, отсутствие UV, неверную подпись и завершение после отзыва. Соблюдены остальные проверки §4.2.
- [ ] #3 Тесты проверяют успешное открытие и доступность PIN при отмене, несовместимости и недоступном офлайн-провайдере. Сквозная проверка с виртуальным аутентификатором остаётся в TASK-128.

<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->

Проверить публичный контракт device-lock через Vitest с настоящими подписями и синтетическими ответами. Для WebAuthn выделить отдельные нажатия после PIN и перед пробным открытием. Проверить отмену, отзыв, паузу PIN, запись и открытие в Chromium.
<!-- SECTION:PLAN:END -->
