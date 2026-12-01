---
id: TASK-041
title: 'Переводы: согласовать поведение внешних ключей на удаление счёта'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-19T13:25:00Z'
updated_date: '2026-12-01T19:32:49Z'
labels:
  - tech-debt
  - db
dependencies: []
references:
  - docs/discovery/phase-3-execution-ledger.md
  - docs/db/schema.dbml
type: chore
ordinal: 39000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up фазы 3. Внешние ключи transfers.from_account_id и transfers.to_account_id на public.accounts остались с фазы 2 с on delete restrict, тогда как три ключа фазы 3 переведены на no action ради починки каскада при удалении профиля. Разнобой безопасен ровно до первой миграции, которая пустит каскад через transfers, — тогда удаление профиля снова упрётся в restrict, и причину будут искать заново.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Поведение ключей transfers согласовано с ключами фазы 3, выбор зафиксирован в задаче с причиной
- [ ] #2 Удаление профиля со счетами и переводами проходит целиком
- [ ] #3 Удаление счёта, на который ссылается перевод, по-прежнему запрещено
- [ ] #4 docs/db/schema.dbml обновлён в той же миграции; тесты покрывают оба сценария удаления
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Проверить на локальной базе (только откатываемые транзакции и временные таблицы), что сейчас происходит при удалении профиля со счетами и переводами и чем restrict отличается от no action при каскаде.
2. RED: интеграционный тест apps/api/test/integration/pg-transfers-fk.test.ts. Каталожная проверка: transfers_from_account_id_fkey и transfers_to_account_id_fkey имеют confdeltype = 'a' (no action), как три ключа фазы 3; сейчас там 'r'. Поведенческие проверки: (а) удаление пользователя (auth.admin.deleteUser → profiles → cascade) со счетами, переводом и его balance entries удаляет всё; (б) прямой delete from accounts для счёта-отправителя и счёта-получателя отклоняется с 23503. Поведенческие проверки зелёные и до миграции, это регрессионные гарды, они в заметках так и помечены.
3. GREEN: новая миграция supabase/migrations/20261201000025_transfers_accounts_fk_no_action.sql (drop и add обоих ключей on delete no action, в одной транзакции миграции). Индексы transfers_from_idx и transfers_to_idx уже есть.
4. docs/db/schema.dbml: заметки к transfers.from_account_id и to_account_id с точной причиной.
5. migration-reviewer по миграции, money-invariants по диффу; bunx supabase migration up, bunx supabase db lint, интеграционные тесты, lint, typecheck, test.
6. Записать выбор с причиной в заметки; то, что вне скоупа (ошибочное обоснование phase-3 в ledger и dbml, вариант deferrable), вынести комментарием.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Проверки на локальной базе (Postgres 17.12, только откатываемые транзакции и временные таблицы, общие данные не тронуты):
- Удаление профиля со счетами и переводом проходит уже с restrict: у каждой пользовательской таблицы свой user_id → profiles on delete cascade, поэтому все строки пользователя удаляются на первом проходе каскада, а проверки внешних ключей запускаются на следующем. С restrict на inflows.income_source_id удаление профиля тоже проходит, то есть исходное падение из ledger фазы 3 на текущей схеме не воспроизводится.
- Когда каскад доходит до ссылающейся строки на уровень глубже (через промежуточную таблицу), restrict, no action и no action deferrable initially immediate падают одинаково (23503). Проходит только deferrable initially deferred. Неотложенный no action ничего не откладывает и срабатывает в тот же момент, что restrict.

TDD: apps/api/test/integration/pg-transfers-fk.test.ts. RED по правильной причине: обе каталожные проверки получили 'r' вместо 'a' (transfers_from_account_id_fkey, transfers_to_account_id_fkey). Три поведенческие проверки (удаление пользователя целиком; отказ в прямом удалении счёта-отправителя и счёта-получателя, у каждой положительный контроль: после удаления перевода тот же delete проходит) зелёные и до миграции. Это регрессионные гарды, они не доказывают саму правку.
<!-- SECTION:NOTES:END -->
