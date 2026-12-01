---
id: TASK-041
title: 'Переводы: согласовать поведение внешних ключей на удаление счёта'
status: Done
assignee:
  - '@claude'
created_date: '2026-09-19T13:25:00Z'
updated_date: '2026-12-01T19:34:52Z'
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
- [x] #1 Поведение ключей transfers согласовано с ключами фазы 3, выбор зафиксирован в задаче с причиной
- [x] #2 Удаление профиля со счетами и переводами проходит целиком
- [x] #3 Удаление счёта, на который ссылается перевод, по-прежнему запрещено
- [x] #4 docs/db/schema.dbml обновлён в той же миграции; тесты покрывают оба сценария удаления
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

Выбор: оба ключа transfers → accounts переведены на on delete no action (не deferrable), так же, как три ключа фазы 3. Миграция 20261201000025_transfers_accounts_fk_no_action.sql снимает и заново добавляет оба ключа одним ALTER TABLE под теми же именами. Индексы transfers_from_idx и transfers_to_idx уже были.
Причина: единообразие. Каждый ключ между пользовательскими таблицами, ссылающийся на родителя, теперь читается одинаково. На поведение это не влияет: неотложенный no action срабатывает в тот же момент, что restrict (проверено пробами выше). Прямое удаление счёта, на который ссылается перевод, по-прежнему отклоняется (23503; до этого API отвечает 409 из deleteAccount). Удаление профиля проходит, потому что transfers каскадно удаляются от profiles напрямую. Вариант deferrable initially deferred, единственный, который пережил бы вложенный каскад, не выбран: он переносит отказ на COMMIT и меняет семантику. Вынесен в комментарий как отдельное решение.

Проверки:
- migration-reviewer: блокирующих замечаний нет. Он прогнал миграцию в BEGIN…ROLLBACK: confdeltype = 'a', ключи не deferrable и провалидированы, прямое удаление даёт 23503, delete from auth.users проходит. По его замечаниям уточнён комментарий миграции: где берётся блокировка счёта и какие блокировки берёт сама миграция.
- money-invariants: нарушений нет.
- bunx supabase migration up: миграция применена к локальной базе. bunx supabase db lint: No schema errors found.
- Интеграционные тесты apps/api: 17 файлов, 73/73 (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY и DATABASE_URL переданы в командной строке). Новый файл: 5/5.
- bunx turbo run lint typecheck test --force: 16/16 задач, 0 из кэша.
- Коммит 8d0bbca. Pre-commit prettier переносит одну строку в тесте, после этого прогон повторён.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-01T19:34:42Z

---

Вне скоупа TASK-041, не чинил:
1. Обоснование ключей фазы 3 неточное. docs/discovery/phase-3-execution-ledger.md:30 и заметки в docs/db/schema.dbml к inflows.income_source_id, inflows.account_id и expenses.category_id утверждают, что no action откладывает проверку до конца оператора, поэтому каскад профиля и проходит. На Postgres 17.12 неотложенный no action срабатывает в тот же момент, что restrict. Каскад профиля проходит с обоими, потому что каждая пользовательская таблица каскадно удаляется от profiles напрямую. С restrict на inflows.income_source_id удаление профиля на текущей схеме тоже проходит. Нужна правка только документации.
2. Если удаление когда-нибудь дойдёт до перевода на уровень глубже, чем до счёта (через промежуточную таблицу или от другого корня, не от profiles), не поможет ни restrict, ни no action. Поможет только deferrable initially deferred, а это перенос отказа на COMMIT. Отдельное решение.
3. Идея гарда: каталожный тест, что у каждой таблицы с внешним ключом на пользовательскую таблицу есть user_id → profiles on delete cascade. Именно это держит удаление профиля.
4. Интеграционные тесты читают SUPABASE_SERVICE_ROLE_KEY и SUPABASE_ANON_KEY, которых нет в apps/api/.env.local. Без них три файла про RLS падают с «supabaseKey is required».

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Ключи transfers.from_account_id и transfers.to_account_id переведены с on delete restrict на on delete no action, как три ключа фазы 3. Это сделано новой миграцией 20261201000025_transfers_accounts_fk_no_action.sql: drop и add в одном ALTER TABLE под теми же именами. docs/db/schema.dbml обновлён в том же коммите (8d0bbca).

Поведение не изменилось, и это проверено. Оба ключа не deferrable, а на Postgres 17.12 такой no action проверяется в тот же момент, что restrict. Прямое удаление счёта, на который ссылается перевод, по-прежнему даёт 23503 (API раньше отвечает 409). Удаление профиля со счетами, переводами и их balance entries проходит целиком. Выбор сделан ради единообразия. Утверждение из ledger фазы 3, будто no action откладывает проверку ради каскада, неточное: подробности в заметках и в комментарии.

Тесты: apps/api/test/integration/pg-transfers-fk.test.ts. Каталожная проверка действия обоих ключей (RED 'r' → GREEN 'a'), удаление пользователя через auth.admin.deleteUser и отказ в прямом удалении счёта-отправителя и счёта-получателя с положительным контролем. Интеграционные тесты 73/73; turbo lint, typecheck и test --force: 16/16. migration-reviewer и money-invariants блокирующих замечаний не нашли.

Риски и follow-up (в комментарии, не сделано): поправить обоснование фазы 3 в ledger и dbml; при каскаде на уровень глубже нужен deferrable initially deferred, это отдельное решение; возможный каталожный гард «каждая пользовательская таблица каскадно удаляется от profiles».
<!-- SECTION:FINAL_SUMMARY:END -->
