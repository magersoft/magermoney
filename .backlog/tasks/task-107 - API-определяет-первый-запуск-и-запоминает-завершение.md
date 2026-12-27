---
id: TASK-107
title: API определяет первый запуск и запоминает завершение
status: In Progress
assignee: []
created_date: '2026-12-27T12:27:58Z'
updated_date: '2026-12-27T12:34:16Z'
labels:
  - phase-6
  - before-design
milestone: m-2
dependencies: []
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 105000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Пустой профиль и импорт с незаполненной датой сейчас неразличимы. Нужен свежий ответ сервера без чтения всей истории браузером.

Спецификация §2.1. Можно до редизайна. Одна ветка task-107.

Общие файлы и возможные конфликты — apps/api/src/modules/profiles/**, apps/api/src/app.ts, packages/contracts/src/{profile,index}.ts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Контракт POST /me/onboarding, OpenAPI и тесты маршрута различают check и finish, отклоняют чужой идентификатор, время клиента и запрос без авторизации.
- [ ] #2 Интеграционный тест на пустом профиле со стартовыми валютами получает offer. Каждый вид данных из §2.1 отдельно даёт done, включая архив и один legacy Snapshot. Чужие строки не влияют.
- [ ] #3 Завершение, повтор после потери ответа и конкурентные check/finish сохраняют первую дату в профиле. Устаревший ответ из кэша не участвует.

<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Проверить контракт и маршрут через HTTP и OpenAPI. В одной транзакции заблокировать профиль и проверить наличие данных владельца. Проверить каждую группу записей, изоляцию и гонки на локальном Postgres.
<!-- SECTION:PLAN:END -->
