---
id: TASK-068
title: >-
  Счета: создание счёта и начального остатка без ключа идемпотентности не
  атомарно
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T20:23:57Z'
updated_date: '2026-12-03T14:39:39Z'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Пауза по просьбе координатора (2026-12-01). Где остановился: код не тронут, незакоммиченных правок нет; изучены create-account.ts, pg-account-repository.ts, shared/idempotency/once.ts и http.ts, план записан. Причина подтверждена: без ключа createOnce передаёт обычные deps.repos, и PgAccountRepository.create пишет accounts и balance_entries двумя автокоммит-запросами.
Что дальше: (1) красный интеграционный тест test/integration/pg-create-account.test.ts по образцу pg-goal-archive.test.ts: createAccount(deps) с opening amount, который Postgres отвергает во втором insert (22P02); проверить, что ошибка пришла оттуда и у пользователя task068-… нет ни счёта, ни записей баланса; тот же сценарий через once() с ключом; счастливый путь без ключа. (2) Починка: обернуть запись в createAccount в deps.uow(async (repos) => repos.accounts.create(...)), поправить комментарий AccountDeps. (3) unit, интеграционные тесты, lint, typecheck, агент money-invariants, коммит через /git-commit.

2026-12-03: пауза снята, main влит (Already up to date).
RED: test/integration/pg-create-account.test.ts, тест без ключа упал на expect(rows(accounts)).toBe(0): получено 1. При этом rejects.toMatchObject({code: 22P02}) прошёл, то есть первая запись прошла, а упала вторая (balance_entries). Счастливый путь и путь с ключом были зелёными с самого начала: путь с ключом атомарен со времён TASK-035.
GREEN: createAccount пишет через deps.uow((repos) => repos.accounts.create(...)). В once этот uow это inThisTransaction, без ключа pgUnitOfWork (sql.begin). Интерфейс репозитория и роут не менялись. Все 3 теста зелёные.
Мутация: убрал транзакцию из once (repos вне uow), тест с ключом покраснел (accounts 1 вместо 0); once.ts восстановлен побайтно (cmp, git diff пуст).
Проверки apps/api: lint exit 0, typecheck exit 0, unit 40 файлов / 300 тестов, интеграция 19 файлов / 83 теста зелёные.
<!-- SECTION:NOTES:END -->
