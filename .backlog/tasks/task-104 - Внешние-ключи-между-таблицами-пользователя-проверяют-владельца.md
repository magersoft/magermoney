---
id: TASK-104
title: Внешние ключи между таблицами пользователя проверяют владельца
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-22T10:38:44Z'
updated_date: '2026-12-22T10:40:11Z'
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
