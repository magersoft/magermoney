---
id: TASK-104
title: Внешние ключи между таблицами пользователя проверяют владельца
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-22T10:38:44Z'
updated_date: '2026-12-22T10:43:08Z'
labels:
  - api
  - db
  - security
dependencies: []
ordinal: 102000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Внешние ключи между таблицами пользователя ссылаются только на id. Проверка внешнего ключа не видит RLS, поэтому человек, узнавший UUID чужой записи, может через PostgREST (anon-ключ лежит в бандле, свой JWT у него есть) вставить свою строку, которая ссылается на чужой счёт, источник, категорию, цель или актив. В лучшем случае владелец потом не может удалить свою запись (500 вместо 409). В худшем чужая строка попадает в его расчёты, если какое-то чтение соединяет таблицы по id без user_id. API этим путём не ходит: он блокирует счета по userId. Найдено агентом TASK-034; snapshot_balances уже ссылается на accounts через (account_id, user_id).

Ключи только по id (по миграциям): transfers.from_account_id и to_account_id, balance_entries.account_id, transfer_id и inflow_id, income_sources.default_account_id, inflows.income_source_id и account_id, expenses.category_id, accounts.goal_id, оценки актива по asset_id.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Каждый внешний ключ между таблицами с user_id ссылается через (id, user_id); у целевых таблиц есть unique (id, user_id)
- [ ] #2 Интеграционный тест: вставка от имени одного пользователя со ссылкой на запись другого отклоняется базой для каждого такого ключа
- [ ] #3 Поведение удаления (cascade, set null, no action) у каждого ключа такое же, как было; для set null обнуляется только ссылочная колонка, а не user_id
- [ ] #4 Чтения, которые соединяют таблицы пользователя, соединяют и по user_id; найденные места исправлены или перечислены в заметках
- [ ] #5 Миграцию проверил агент migration-reviewer, в том числе применимость к существующим данным прода
- [ ] #6 bun run lint, bun run typecheck и bun run test проходят; интеграционные тесты API прогнаны на своей базе
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Сверить список ключей с миграциями и живой схемой (pg_constraint общей базы, только чтение): 11 ключей по одному id — transfers.from/to_account_id, balance_entries.account_id/transfer_id/inflow_id, income_sources.default_account_id, inflows.income_source_id/account_id, expenses.category_id, accounts.goal_id, asset_valuations.asset_id.
2. Своя база t104 на том же сервере: pg_dump --schema-only базы postgres (+ данные currencies) -> t104. Общую базу не трогаю.
3. TDD: новый интеграционный тест apps/api/test/integration/pg-owner-scoped-keys.test.ts (пользователи через newDbUser). Для каждого ключа: (а) схема — ключ (col, user_id) -> (id, user_id), действие удаления как было, для set null обнуляется только ссылочная колонка (confdelsetcols); (б) вставка от имени B (role authenticated, RLS) со ссылкой на запись A отклоняется 23503 этим ключом, а ссылка на свою запись проходит (позитивный контроль); (в) поведение удаления: set null оставляет user_id, cascade/no action как раньше; удаление пользователя с полным графом записей проходит. Прогнать на t104 до миграции — красный по правильной причине.
4. Миграция 2026122210xxxx_owner_scoped_foreign_keys.sql: unique (id, user_id) на transfers, inflows, income_sources, expense_categories, goals, assets; предпроверка DO-блоком, которая считает строки с чужими ссылками по каждому ключу и падает одним понятным исключением с перечнем ключей и количеств (без id и сумм); затем drop/add каждого ключа под тем же именем как составного, с тем же on delete, set null (col). Без BEGIN/COMMIT и CONCURRENTLY: CLI применяет файл в одной неявной транзакции, так что падение откатывает всё.
5. Применить миграцию к t104, тест зелёный; прогнать на t104 интеграционные тесты, которые работают без GoTrue (newDbUser), плюс проверить существующие тесты на имена ключей.
6. Чтения API, соединяющие таблицы пользователя: проверить join/подзапросы (accounts+balance_entries, assets+asset_valuations, snapshots+дочерние, import run.ts) — все соединяют по user_id; записать в заметки.
7. docs/db/schema.dbml: заметки о составных ключах.
8. migration-reviewer по миграции (в т.ч. применимость к данным прода), money-invariants по диффу; lint/typecheck/test; удалить t104; финализация и письмо координатору.
<!-- SECTION:PLAN:END -->
