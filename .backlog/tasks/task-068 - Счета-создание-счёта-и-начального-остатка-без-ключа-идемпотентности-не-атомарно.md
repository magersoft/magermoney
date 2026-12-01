---
id: TASK-068
title: >-
  Счета: создание счёта и начального остатка без ключа идемпотентности не
  атомарно
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T20:23:57Z'
updated_date: '2026-12-01T20:27:03Z'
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

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Причина: createAccount зовёт deps.repos.accounts.create вне deps.uow. С ключом createOnce/once подменяет repos на транзакционные, без ключа createOnce передаёт обычные deps.repos, и PgAccountRepository.create пишет accounts и balance_entries двумя автокоммит-запросами.
2. Красный тест (интеграционный, test/integration/pg-create-account.test.ts): use case createAccount на настоящей БД с начальным остатком, который Postgres отвергает во втором insert (balance_entries, код 22P02). Ожидание: исключение пришло из второй записи и у пользователя нет ни счёта, ни записей баланса. Тот же сценарий через once() с ключом и счастливый путь без ключа (один счёт, одна запись начального остатка).
3. Починка без дублирования: createAccount делает запись внутри deps.uow(async (repos) => repos.accounts.create(...)). Внутри once uow уже присоединяется к его транзакции (inThisTransaction), без ключа pgUnitOfWork открывает sql.begin. Интерфейс репозитория и роут не меняются.
4. Обновить комментарий AccountDeps. Прогнать unit, интеграционные тесты, lint, typecheck; агент money-invariants перед коммитом; коммит через /git-commit.
<!-- SECTION:PLAN:END -->
