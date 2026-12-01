---
id: TASK-068
title: >-
  Счета: создание счёта и начального остатка без ключа идемпотентности не
  атомарно
status: To Do
assignee: []
created_date: '2026-12-01T20:23:57Z'
labels:
  - api
  - tech-debt
dependencies: []
references:
  - apps/api/src/modules/accounts
type: chore
ordinal: 66000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-035. pg-account-repository.create пишет счёт и его начальный остаток двумя запросами вне общей транзакции. С ключом Idempotency-Key запись теперь атомарна, без ключа — нет: сбой между запросами оставит счёт без начального остатка. AGENTS.md требует, чтобы запись в несколько таблиц шла через deps.uow.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Создание счёта с начальным остатком идёт одной транзакцией независимо от наличия ключа
- [ ] #2 Тест доказывает, что сбой второй записи не оставляет счёт без остатка
<!-- AC:END -->
