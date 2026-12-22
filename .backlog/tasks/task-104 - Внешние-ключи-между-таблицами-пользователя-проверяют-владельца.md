---
id: TASK-104
title: Внешние ключи между таблицами пользователя проверяют владельца
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-22T10:38:44Z'
updated_date: '2026-12-22T10:52:17Z'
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
- [x] #1 Каждый внешний ключ между таблицами с user_id ссылается через (id, user_id); у целевых таблиц есть unique (id, user_id)
- [x] #2 Интеграционный тест: вставка от имени одного пользователя со ссылкой на запись другого отклоняется базой для каждого такого ключа
- [x] #3 Поведение удаления (cascade, set null, no action) у каждого ключа такое же, как было; для set null обнуляется только ссылочная колонка, а не user_id
- [x] #4 Чтения, которые соединяют таблицы пользователя, соединяют и по user_id; найденные места исправлены или перечислены в заметках
- [x] #5 Миграцию проверил агент migration-reviewer, в том числе применимость к существующим данным прода
- [x] #6 bun run lint, bun run typecheck и bun run test проходят; интеграционные тесты API прогнаны на своей базе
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Ключи сверены с живой схемой (pg_constraint общей базы, только чтение): ровно 11 ключей по одному id, список совпадает с описанием задачи. Других ключей между таблицами с user_id нет, кроме уже составных ключей snapshot_*.

TDD. Тест apps/api/test/integration/pg-owner-scoped-keys.test.ts (35 проверок): форма каждого ключа (колонки, цель, правило удаления, confdelsetcols для set null); общий тест «ни одного ключа между двумя таблицами с user_id по одному id» (сторожит и будущие миграции); вставка и обновление от имени B (role authenticated, RLS) со ссылкой на запись A отклоняются 23503 именно этим ключом, с позитивным контролем на свою запись; правило удаления каждого ключа; удаление пользователя со всем графом. До миграции на t104: 23 красных по правильной причине (схема — нет user_id в колонках; вставка — promise resolved instead of rejecting), 12 зелёных (правила удаления не менялись).

Миграция 20261222104000_owner_scoped_foreign_keys.sql. Имена ключей сохранены (pg-transfers-fk и прочие тесты, читающие имена, не меняются). Предпроверка DO-блоком считает чужие ссылки по каждому ключу и падает одним исключением со списком ключей и количеств, без id и сумм. Проверено на t104: красный прогон оставил по одной чужой ссылке на ключ — миграция упала с перечнем всех 11 ключей, схема не изменилась. Без предпроверки миграция падает на первом ключе с одной строкой в сообщении и тоже откатывается целиком (одна транзакция, как у supabase CLI). После чистки миграция применилась, тест 35/35.

Мутации по одному ключу на t104 (ключ возвращён к виду «только id»): каждый мутант краснит ровно свои три теста (форма, общий тест, чужая вставка/обновление). Голый set null без списка колонок на двух ключах ловят тест формы и тест правила удаления.

На t104 также зелёные pg-phase5-rls, pg-snapshots, pg-delete-account-concurrency (кроме одного теста на newUser, ему нужен GoTrue общей базы).

Существующие тесты pg-phase3-rls (inflow на чужой source) и pg-phase4-rls (goal_id на чужую цель) описывали дыру как допустимую («The FK passes»); переписал на ожидание 23503 от базы. Они ходят через GoTrue/PostgREST общей базы, на t104 не запускаются — прогонит координатор после применения миграции.

Чтения API, соединяющие таблицы пользователя (AC #4), — все соединяют и по user_id, исправлять нечего: pg-account-repository (lateral balance_entries: e.account_id = a.id and e.user_id = a.user_id), pg-asset-repository (lateral asset_valuations по asset_id и user_id), pg-snapshot-repository (три подзапроса по snapshot_id и user_id), pg-balance-repository (подзапрос курсора по id и user_id), scripts/import/run.ts (два not exists по ссылке и user_id). Запросы по ссылочным колонкам (from/to_account_id, account_id, transfer_id, inflow_id, income_source_id, category_id, goal_id, asset_id) везде с user_id = ${userId}. Web в базу напрямую не ходит.

docs/db/schema.dbml: заметки о составных ключах и unique (id, user_id) у целевых таблиц; заодно убрал неверное «deferred for the profile cascade» в заметках трёх ключей, которые переписывал (ключи не deferrable).

Ревью. migration-reviewer: безопасно применять на прод как есть; предпроверка покрывает ровно то, что проверит добавление ключа (MATCH SIMPLE, null-ссылки пропускаются, user_id not null), шесть новых unique не могут упасть (id и так первичный ключ), частичного состояния нет. Два неточных комментария в миграции (блокировки: родители тоже держатся эксклюзивно; у income_sources.default_account_id нет своего индекса) исправил; финальный файл применён к чистой копии схемы t104b: 15 составных ключей (11 новых + 4 snapshot), копия удалена. money-invariants: замечаний нет, вывод о чтениях подтверждён независимо (pg-rate-repository:49 читает user_currencies по коду без user_id намеренно — это сбор валют всех пользователей для загрузки курсов, наружу уходят только колонки глобальной currencies). supabase db lint --level warning против t104: ошибок нет. Drift-проверку (db reset + db diff) локально не гонял: reset на общей базе запрещён; её запускает CI на pull request.

Итоговые прогоны: bun run lint, bun run typecheck, bun run test по монорепо — зелёные (api 43 файла, web 127, ui 37, domain 31, contracts 5). Интеграционные на t104 после коммита: pg-owner-scoped-keys 35/35, pg-phase5-rls, pg-snapshots, pg-delete-account-concurrency — 66 из 67, единственный упавший создаёт пользователя через GoTrue (supabaseUrl is required), на копии не запускается. База t104 удалена; в общей базе ничего не менял, пользователей в общем GoTrue не создавал, dev-серверы не запускал.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-22T10:52:08Z

---

Вне скоупа, по ревью миграции (не чинил): 1) у income_sources.default_account_id никогда не было индекса — ключ при удалении счёта ищет через income_sources_user_idx, на личных объёмах безвредно. 2) Составные ключи без on update: user_id строки, на которую ссылаются другие, теперь не поменять, не сняв ключи (ручной перенос данных между пользователями). В коде таких мест нет. 3) Job staging в db.yml выключен (STAGING_ENABLED), lint и drift-проверка миграций идут только на pull request — предпроверка впервые увидит реальные данные на проде; если там есть чужие ссылки, push упадёт целиком с перечнем ключей.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Внешние ключи между таблицами пользователя теперь проверяют владельца. Одиннадцать ключей, которые ссылались только на id (transfers.from/to_account_id, balance_entries.account_id/transfer_id/inflow_id, income_sources.default_account_id, inflows.income_source_id/account_id, expenses.category_id, accounts.goal_id, asset_valuations.asset_id), переведены на (колонка, user_id) -> (id, user_id), как у snapshot_balances. Имена ключей и правила удаления прежние; оба set null обнуляют только свою колонку. У целевых таблиц добавлен unique (id, user_id). Миграция 20261222104000_owner_scoped_foreign_keys.sql сначала считает строки с чужими ссылками по каждому ключу и, если такие есть, падает одним сообщением с перечнем ключей и количеств, ничего не изменив.

Зачем: проверка внешнего ключа не видит RLS, и через PostgREST можно было повесить свою строку на чужой счёт, источник, категорию, цель или актив.

Чтения API, соединяющие таблицы пользователя, уже соединяют и по user_id, исправлять было нечего (перечень в заметках). Два RLS-теста, где старая дыра описывалась как допустимая, теперь ждут отказа базы (23503).

Проверка: новый интеграционный тест (35 проверок: форма каждого ключа, общий сторож «ни одного ключа по одному id», чужая вставка и обновление по каждому ключу с позитивным контролем, правила удаления, удаление пользователя) — красный до миграции по правильной причине, зелёный после; мутации по одному ключу краснят ровно его тесты. Предпроверка и атомарность проверены на своей копии t104. migration-reviewer: безопасно для прода; money-invariants: без замечаний. lint, typecheck, test по монорепо зелёные.

Риски: при наличии чужих ссылок на проде push миграции упадёт целиком (так задумано). Тесты на GoTrue (в том числе два правленых RLS-теста и один в pg-delete-account-concurrency) на копии не запускались — нужен прогон на общей базе после применения миграции.
<!-- SECTION:FINAL_SUMMARY:END -->
