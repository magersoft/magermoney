---
id: TASK-034
title: 'Snapshots: хранение снимков и API закрытия месяца'
status: Done
assignee:
  - '@claude'
created_date: '2026-09-19T13:24:00Z'
updated_date: '2026-12-22T10:34:28Z'
labels:
  - phase-5
  - api
  - web
  - db
milestone: m-1
dependencies:
  - TASK-098
references:
  - docs/db/schema.dbml
  - CONTEXT.md
  - docs/adr
  - docs/adr/0019-month-close-is-manual-and-has-no-spends.md
documentation:
  - docs/superpowers/specs/2026-12-05-phase-5-month-close-design.md
  - docs/superpowers/plans/2026-12-05-phase-5-month-close.md
type: feature
ordinal: 32000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Закрытому месяцу нужно место, где его цифры больше не меняются: остатки, курсы и план на день закрытия. Без этого «Итоги» пересчитывались бы при каждой правке счёта или курса.

Скоуп уточнён спекой фазы 5 (TASK-030, ADR 0019) и отличается от первоначального: крона и черновика нет, снимок делает сервер, когда владелец закрывает месяц вручную. Последний закрытый месяц можно переснять с комментарием. Таблицы spends и ответа 409 budget_has_spends не будет.

Здесь хранение, API и защита счёта от удаления. Экран закрытия — TASK-100, импорт истории из таблицы — TASK-099. План: задачи 10–14.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Миграция создаёт snapshots, snapshot_balances, snapshot_rates и snapshot_totals с user_id и RLS, на пользователя и месяц один снимок; миграцию проверил агент migration-reviewer; docs/db/schema.dbml обновлён, таблицы spends в нём нет
- [x] #2 POST /snapshots одной транзакцией замораживает последние остатки активных счетов, все видимые в этот день курсы и план трат закрываемого месяца в долларах; правки расходов и бюджетов после закрытия снимок не меняют
- [x] #3 Закрыть можно только месяц, следующий за последним снимком, и только когда он закончился; иначе, при повторном закрытии и без активных счетов — 409; повтор с тем же Idempotency-Key возвращает первый ответ
- [x] #4 Переснять можно только последний закрытый в приложении месяц, в календарный месяц его закрытия и с непустым комментарием; пересъёмка заменяет остатки, курсы, план и дату, в остальных случаях 409 snapshot_not_retakeable
- [x] #5 Счёт, который есть в закрытом месяце, нельзя удалить: API отвечает 409 account_in_snapshot, а экран счёта предлагает архив
- [x] #6 Снимок из таблицы хранит только итоги в USD, EUR и RUB и не пересчитывается в другие валюты
- [x] #7 Чужие снимки нельзя ни прочитать, ни переснять; запросы фильтруют по userId, RLS закрыт интеграционными тестами
- [x] #8 bun run lint, bun run typecheck и bun run test проходят; интеграционные тесты API прогнаны на своей базе, а не на общей
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Шаги плана фазы 5, задачи 10–14, по порядку; каждый шаг — TDD (сначала падающий тест по правильной причине) и свой коммит через /git-commit.

1. Задача 10 (домен + контракты). packages/domain/src/snapshot.ts: monthPlannedOutgoUsd (monthPlan с today = lastDayOf(month), display USD; null, если ничего не активно; ошибка RateMissingError, если что-то из плана нечем оценить — молча выкидывать нельзя) и previewSnapshot (только неархивные счета, takenOn = today, все курсы датированы today). packages/contracts/src/snapshot.ts: SnapshotDtoSchema, CloseMonthInputSchema, RetakeInputSchema (+ MonthKeySchema). Тесты домена (100 % покрытия) и контрактов.
2. Задача 11 (БД). Миграция 20261222000027_snapshots.sql: snapshot_kind, snapshots, snapshot_balances, snapshot_rates, snapshot_totals с user_id + RLS, unique (user_id, month), проверки из спеки §4, account_id on delete no action, index (account_id), totals только USD/EUR/RUB. Свою базу t034 восстанавливаю из pg_dump --schema-only базы postgres (+ данные currencies), применяю миграцию только к t034. Интеграционные тесты (RLS через set role authenticated + jwt claims, ограничения, каскад, FK) гоняю на t034. migration-reviewer до коммита. docs/db/schema.dbml: четыре таблицы, snapshot_kind, без spends и без «draft by cron».
3. Задача 12 (API list + close). Модуль apps/api/src/modules/snapshots (application/{snapshot-repository,dto,snapshots,close}, infrastructure/{memory,pg}-snapshot-repository, http/routes). POST /snapshots через createOnce; внутри одного deps.uow: блокировка владельца, проверка месяца тем же closableMonth (уже закрытый → month_already_closed, иначе month_not_closable), блокировка активных счетов, курсы дня через pickRatesOn, план через monthPlannedOutgoUsd, previewSnapshot, insertClosed (on conflict do nothing → month_already_closed), без активных счетов → no_accounts. GET /snapshots. Repos.snapshots в app.ts, pg-unit-of-work, test helpers. Тесты на memoryUnitOfWork с фиксированными часами, money-invariants.
4. Задача 13 (retake). POST /snapshots/{id}/retake: только последний, только closed, только в календарный месяц takenOn, непустой комментарий; заменяет остатки, курсы, план, takenOn и комментарий в одном deps.uow; иначе 409 snapshot_not_retakeable, чужой id → 404. money-invariants.
5. Задача 14 (удаление счёта). delete-account: исход has_snapshots → 409 account_in_snapshot (pg-проверка snapshot_balances под той же блокировкой). Web: ключ ошибки в error-messages.ts и в обеих локалях (/humanize-text), тест экрана счёта; ux-patterns по паттерну отказа в удалении.
6. Сдача: lint/typecheck/test целиком, интеграционные на t034, удалить t034, остановить свои процессы, финализация задачи, письмо координатору.

Итог против плана: блокировку владельца из шага 3 в итоге убрал (ни один тест не отличал её от блокировок строк и уникального ключа); вместо неё закрытие блокирует активные счета, а retake повторяет проверку «последний ли» после блокировки счетов. Подробности в ledger.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Коммиты в ветке task-034: 27b28ac (домен и контракты), 65ff973 (миграция), aaaf540 (GET и POST /snapshots), d5836b7 (retake), 769c6f0 (запрет удаления счёта, web), d9e447e (составной ключ на счёт в snapshot_balances).

Решения записаны в docs/discovery/phase-5-execution-ledger.md, раздел TASK-034. Коротко:
- План месяца считается на его последний день: расход, закончившийся 15-го, в план не входит (так в спеке §5.4, тест плана говорил обратное).
- Если позицию плана нечем оценить, закрытие отказывает с 422 RATE_MISSING и ничего не пишет; null бывает, только если ничего не запланировано.
- В миграции сверх спеки: составные ключи детей на (snapshot_id, user_id) и (account_id, user_id), проверка «taken_on не раньше следующего месяца», плюс unique (id, user_id) на accounts.
- Repos получил rates: курсы читаются в транзакции закрытия (спека §5, шаг 3), иначе закрытие с Idempotency-Key держит одно соединение пула и ждёт второе.
- Блокировку владельца (advisory lock) из плана убрал: проба с отключённой блокировкой оставила все тесты зелёными. Параллельные закрытия разводит уникальный ключ, пересъёмки — блокировки счетов и строки снимка. Закрытие блокирует активные счета (без этого гонка с удалением давала 500, доказано пробой). Пересъёмка повторяет проверку «последний ли» после блокировки счетов, иначе закрытие следующего месяца её обгоняет.
- closableMonth, RateTable и monthPlannedOutgoUsd расширены по типам (Pick<Snapshot,'month'>, CurrencyLookup), поведение не менялось.

ux-patterns. pattern_advisor для отказа в удалении предложил notification и modal. get_pattern notification: сказать, что случилось и что делать дальше, не прятать критичное автоматически. Взял: текст называет причину и единственный выход («Счёт учтён в закрытом месяце. Его можно только архивировать.»), формат тоста как у отказов из-за переводов и поступлений; архив в меню «⋯» рядом. check_accessibility на диалоге подтверждения отметил отсутствие role="dialog" и имени. Это ложное срабатывание статического разбора: в живом снимке диалог рендерится как alertdialog «Удалить счёт?». Идея кнопки «В архив» прямо в тосте касается всех трёх отказов, оставил комментарием.

Скиллы. /humanize-text — для обеих строк локалей. /vue-ddd-architecture — структуру web не менял: добавил ключ в error-messages.ts и строки. /impeccable — разметку не трогал, только текст тоста. /frontend-design и /animate не нужны.

Проверка:
- bun run lint, typecheck и test по монорепо зелёные: web 1019, api 326, domain 251 при 100 % покрытия, contracts 59, ui 617.
- Интеграционные тесты гонял на своей базе t034: копия схемы postgres, к ней применена новая миграция. Это pg-phase5-rls (22), pg-snapshots (7) и две детерминированные гонки «закрытие против удаления» в pg-delete-account-concurrency. Пользователей создавал SQL-запросом прямо в auth.users копии, потому что supabase-js ходит только в общую базу.
- Живая проверка: API на 3013 поверх t034, web на 5183, встроенный браузер Orca. Закрыл ноябрь через POST /snapshots, затем удаление счёта: DELETE → 409, тост с новым текстом, счёт остаётся на экране, архивирование из меню → 200.
- После проверки: базу t034 удалил, временного пользователя из общего GoTrue удалил, серверы остановил. Общую базу не менял.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-22T10:08:25Z

---

Вне скоупа (migration-reviewer): snapshot_balances.account_id, как inflows.account_id и transfers.*_account_id, ссылается на accounts(id) без user_id. Кто знает UUID чужого счёта, может записать строку под своим снимком и тем самым помешать владельцу удалить счёт (FK no action вместо 409). Нужен общий проход по ключам на accounts: составные (account_id, user_id) и unique (id, user_id) на accounts. Сам не чиню.

---

author: @claude
created: 2026-12-22T10:29:22Z

---

Дополнение к комментарию #1. snapshot_balances теперь ссылается на счёт составным ключом (account_id, user_id), а в accounts добавлен unique (id, user_id). Через снимок чужой счёт больше не заблокировать. В transfers.from_account_id и to_account_id и в inflows.account_id дыра осталась: ключ только по id плюс on delete no action, а RLS проверяет лишь user_id самой строки. Тот, кто знает UUID чужого счёта, может создать свой перевод или поступление на этот счёт, и удаление счёта упадёт на внешнем ключе с 500. Для исправления нужна новая миграция: пересоздать эти ключи как (…_account_id, user_id) → accounts(id, user_id). Перед этим проверить на проде, что нет строк, у которых user_id не совпадает с владельцем счёта. income_sources.default_account_id (set null) и balance_entries.account_id (cascade) удаление не блокируют, но чужой id тоже принимают. Сам не чиню.

---

author: @claude
created: 2026-12-22T10:34:20Z

---

Порядок выката (migration-reviewer). После мержа в main пуш сразу выкатывает API на Vercel, а миграция в прод ждёт ручного подтверждения. Пока она не применена, DELETE /accounts/{id} (считает snapshot_balances) и маршруты /snapshots отвечают 500. Миграцию 20261222000027 нужно подтвердить сразу после пуша. Добавление unique (id, user_id) на accounts берёт короткую эксклюзивную блокировку таблицы, на маленькой таблице это меньше секунды.

---

author: @claude
created: 2026-12-22T10:34:21Z

---

Мелочи с экрана счёта, не чинил. 1) Текст диалога удаления (accounts.detail.deleteBody) упоминает только переводы, хотя удаление теперь запрещают ещё поступления и закрытые месяцы. 2) Отказ в удалении (переводы, поступления, закрытый месяц) показывается тостом без действия; кнопка «В архив» прямо в тосте сэкономила бы шаг. Сейчас архив в меню «⋯». 3) Ключи ошибок month_not_closable, month_already_closed, no_accounts и snapshot_not_retakeable по плану (задача 18) добавляются вместе с экраном закрытия в TASK-100.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Снимки месяца хранятся в четырёх таблицах (snapshots, snapshot_balances, snapshot_rates, snapshot_totals) с user_id, RLS и составными ключами на владельца. API: GET /snapshots; POST /snapshots закрывает месяц, предложенный closableMonth, в одной транзакции: последние остатки активных счетов, все видимые курсы дня, план месяца в USD; работает через Idempotency-Key. POST /snapshots/{id}/retake пересъёмка: только последний закрытый месяц, только в месяц закрытия, с комментарием. DELETE /accounts/{id} отвечает 409 account_in_snapshot, экран счёта показывает, что счёт можно только архивировать. Все отказы срабатывают до первой записи; гонки закрытия, пересъёмки и удаления проверены на Postgres с удерживаемой транзакцией. Проверка: lint, typecheck и test по монорепо зелёные; интеграционные тесты на своей базе t034 (после работы удалена); живая проверка экрана счёта на 3013/5183. Риски: миграцию в прод подтвердить сразу после пуша, иначе удаление счёта и /snapshots отвечают 500. В transfers и inflows осталась дыра с чужим account_id (комментарий в задаче). Решения в docs/discovery/phase-5-execution-ledger.md.
<!-- SECTION:FINAL_SUMMARY:END -->
