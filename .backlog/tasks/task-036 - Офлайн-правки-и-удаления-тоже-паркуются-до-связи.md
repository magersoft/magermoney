---
id: TASK-036
title: 'Офлайн: правки и удаления тоже паркуются до связи'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-19T13:24:00Z'
updated_date: '2026-12-03T15:10:10Z'
labels:
  - tech-debt
  - web
dependencies:
  - TASK-035
references:
  - docs/discovery/phase-3-execution-ledger.md
  - AGENTS.md
type: enhancement
ordinal: 34000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up фазы 3 (перенесён из фазы 2). Сейчас офлайн-парковка мутаций покрывает только три операции: запись баланса, создание перевода и создание Inflow. Правки и удаления ждут сети: в метро пользователь может добавить поступление, но не может исправить в нём опечатку — форма просто висит. Реестр офлайн-мутаций у каждого модуля лежит в offline.ts, так что расширение идёт по уже готовому каналу.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Правка и удаление Inflow, перевода и записи баланса паркуются офлайн и проигрываются при связи
- [x] #2 Оптимистичное состояние отражает правку и удаление, откат работает при отказе сервера
- [x] #3 Порядок операций сохраняется: правка после создания не обгоняет создание
- [x] #4 Тесты офлайн-мутаций покрывают правку и удаление
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Одна очередь для записей журнала. Все девять записей, которые добавляют, меняют или убирают Balance entry (запись/правка/удаление баланса, создание/правка/удаление перевода и Inflow), получают общий TanStack scope `journal` в своих mutation defaults. Проверено в query-core 5.102.8: мутации одного scope идут строго по очереди; при hydrate scope переносится, а defaults по mutationKey подмешиваются при build, так что replay идёт в том порядке, в каком записи делались (AC #3).
2. settledOrParked: «parked» только при isPaused и отсутствии сети. Мутация, которая онлайн ждёт в очереди scope, тоже isPaused, но она не припаркована: форма ждёт, а не говорит «отправим при связи».
3. Временные id (AC #3). Оптимистичная строка Inflow получает id `pending-<idempotencyKey>`. Когда создание проходит, связь pending-id → настоящий id кладётся в кэш запросов (отдельный ключ), поэтому она персистится вместе с припаркованными мутациями и стирается при выходе. Правка и удаление перед отправкой разрешают id. Если создание отказано, правка падает без сети и откатывается. Код в shared/api.
4. Шесть новых mutationKey в mutation-defaults своих модулей: UPDATE_/DELETE_INFLOW, UPDATE_/DELETE_TRANSFER, EDIT_/DELETE_BALANCE. Экспорт через offline.ts, регистрация существующими register*Mutations; main.ts и replayOfflineMutations не меняются. Проверка владельца через assertOwner, как у создания.
5. Оптимистичное состояние (AC #2): Inflow переносится между кэшами списков по matchesInflowParams, баланс счёта меняется на разницу зачисления; перевод патчит списки и оба баланса так же, как пересчитывает сервер; правка/удаление записи баланса патчит журнал и баланс счёта (после удаления балансом становится следующая запись). Только Decimal. onError откатывает снимок (кроме ForeignWriteError), onSettled инвалидирует.
6. Повтор правки и удаления: вариант по решению владельца (A — без правки API, 404 на повторный DELETE = уже удалено; B — Idempotency-Key на PATCH/DELETE шести маршрутов, как в ADR 0007).
7. Composables правки и удаления переходят на mutationKey + settledOrParked и возвращают WriteOutcome. InflowSheet, TransferSheet и RecordBalanceSheet закрываются и показывают тост для припаркованной правки или удаления. Новый текст для удаления пропускаю через humanize-text.
8. TDD: офлайн-тесты (пауза → dehydrate → hydrate → replay) для шести новых записей; оптимизм и откат; создание + правка его оптимистичной строки уходят по порядку, PATCH идёт на настоящий id; settledOrParked в очереди онлайн; тесты листов на припаркованную правку/удаление.
9. ADR 0008 с решением; money-invariants перед коммитом; lint/typecheck/test.

6 (решено владельцем 2026-12-03): вариант A — API не трогаем. Повтор PATCH безвреден (проверено по use cases update в api), 404 на DELETE клиент считает «уже удалено». Записать в ADR 0008.

10 (добавлено по итогам аудита): pendingUnlessParked — кнопка формы остаётся занятой, пока запись онлайн ждёт в очереди; припаркованная отпускает форму.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[2026-12-01, пауза по просьбе координатора] Где остановился: только исследование, кода и коммитов нет, статус не менял (To Do), план в задачу ещё не записан.

Что прочитано: AGENTS.md, CONTEXT.md, ADR 0007, app/query.ts, app/main.ts, shared/api/{idempotency,offline-write}.ts, mutation-defaults.ts в accounts/income/transfers/profile, composables правок и удалений (useEditBalance/useDeleteBalance, useUpdateInflow/useDeleteInflow, useUpdateTransfer/useDeleteTransfer — сейчас все шесть без mutationKey и без офлайн-парковки), api/src/shared/idempotency (createOnce работает только для create).

Наброски дизайна (ещё не согласованы):
1. Шесть новых mutationKey в mutation-defaults своих модулей, экспорт через offline.ts, регистрация существующими register*Mutations в main.ts — второй канал не заводим.
2. Порядок (AC #3): общий scope TanStack для записей журнала (create/update/delete баланса, перевода, Inflow), чтобы правка ждала создание и при обычной работе, и при replay. Проверить: в query-core ожидание очереди scope ставит isPaused=true, тогда settledOrParked ошибочно скажет «parked» онлайн — возможно, parked = isPaused && офлайн.
3. Правка/удаление ещё не отправленного Inflow: у оптимистичной строки временный id. План: id строки выводить из idempotencyKey создания, а при отправке правки разрешать его в настоящий id; соответствие хранить в кэше запросов (отдельный ключ), чтобы оно переживало перезагрузку вместе с припаркованными мутациями. Не разрешился — правка падает без сети, откат и refetch.
4. Оптимизм (AC #2): правка/удаление патчат списки (Inflow — по matchesInflowParams, переносом между окнами) и баланс счёта на разницу через Decimal; onError откатывает снимок (кроме ForeignWriteError), onSettled инвалидирует.
5. Решение для владельца до кода: ключ идемпотентности для PATCH/DELETE. Вариант A (без правки API): PATCH задаёт абсолютные значения, и повтор безвреден (нужно проверить use cases update в api), а 404 на повторный DELETE клиент считает успехом. Вариант B (по ADR 0007): обобщить createOnce на PATCH/DELETE шести роутов, повтор DELETE получает первый 204. Склоняюсь к A, но это надо согласовать с владельцем.

Следующий шаг после паузы: проверить в node_modules/@tanstack/query-core (mutation.js, mutationCache.js, hydration.js) поведение scope/isPaused/порядок при hydrate; прочитать update/delete use cases inflows/transfers/balances в apps/api; записать план через --plan; задать владельцу вопрос A/B; потом TDD.

Для TASK-067: временные id и scope живут в той же персистентной копии, что и припаркованные мутации; если buster начнёт сохранять мутации, нужно сохранять и карту id, а scope id держать стабильным между релизами.

[2026-12-03] Сделано (TDD, тесты test/offline-queue.test.ts и test/journal-offline.test.ts, 31 зелёный):
- shared/api/pending-ids.ts: pending-id строки ↔ настоящий id через кэш запросов ['offline','pending-ids'] (персистится, стирается при выходе); UnsentRowError для правки строки, чьё создание отказано.
- shared/api/write-queue.ts: invalidateWhenDrained — refetch после записи в очереди ждёт, пока очередь опустеет, иначе refetch между двумя записями затирает оптимизм второй.
- settledOrParked: parked = paused && офлайн; заодно исправлен скрытый дефект: при isPaused=true в момент вызова immediate-watch обращался к stop до инициализации (ReferenceError, промис не резолвился). С очередью этот путь стал реальным.
- goneIsDone: 404 на DELETE = уже удалено (решение A).
- JOURNAL_SCOPE в accounts/offline.ts; scope у record balance, create transfer, create inflow и шести новых правок/удалений; mutationFn с assertOwner и sentIdOf.
- transfers/mutation-defaults.ts теперь импортирует ACCOUNTS_KEY из accounts/offline, а не из барреля (follow-up из ledger закрыт попутно, раз файл всё равно правился).
Мутационные пробы: без scope у create transfer падает тест порядка; без sentIdOf — три теста pending-id; без goneIsDone — тест 404. Все файлы восстановлены по cmp.
Дальше: оптимистичное состояние и откат для шести записей, id оптимистичной строки Inflow = pendingId(key), composables + листы.

[2026-12-03] Вторая половина:
- Оптимизм и откат (test/journal-optimistic.test.ts, 12): Inflow переезжает между списками по matchesInflowParams и сдвигает баланс на разницу зачисления; перевод патчит все списки и оба баланса (у одной валюты сохраняет комиссию, как сервер); правка записи баланса патчит журнал и счёт, удаление возвращает счёт к предыдущей записи или к null. Чистые расчёты в optimistic-*.ts, только Decimal. Откат снимка пропускается для ForeignWriteError и UnsentRowError (refetch вместо снимка). Мутационные пробы: без пропуска UnsentRowError, без сохранения комиссии, без standingOf — тесты краснеют; файлы восстановлены по cmp.
- Composables правки/удаления переведены на mutationKey + settledOrParked и возвращают WriteOutcome (test/journal-composables.test.ts, 12). Листы закрываются и пишут тост при припаркованной правке (offline.saved) и удалении (новая строка offline.deleted: «Удалено на устройстве. Отправим, когда появится связь.»; прошла через humanize-text), test/journal-sheets-offline.test.ts, 6.
- Найдено аудитом и исправлено: isPending = pending && !paused отпускал кнопку, пока запись онлайн ждёт в очереди (риск второго нажатия). Новый pendingUnlessParked (paused && офлайн = не ждём), подключён в девяти composables журнала; тест в offline-queue.test.ts.
- ux-patterns (Notification): описывать случившееся прямо, тон успеха и ошибки различать, держать фидбек в одном месте. Принял: тот же канал тостов, что у припаркованного создания, прямой текст; отказ при replay по-прежнему откатывается молча — вынесено комментарием.
- impeccable audit: разметка не менялась; детектор --changed и по трём листам = 0 находок (с положительным контролем: на файле с заведомыми антипаттернами он их находит).
- money-invariants: нарушений нет (Decimal, assertOwner у всех шести новых записей, логов нет, оптимистичная арифметика совпадает с use cases API).
- Живая проверка (API :3000 + Vite :5173 на общем Supabase, свой пользователь task036-…@example.com, удалён после): офлайн создан Inflow 1000 на счёт (строка pending-…), исправлен на 1200, удалён засеянный Inflow; сервер не менялся; вкладка закрыта; новая вкладка онлайн — на сервере ровно один Inflow 1200 на счёте, баланс 100 → 1300, удалённый ушёл, pending-строк на экране нет. Порты освобождены.
- Для TASK-067: карта pending-id лежит в том же персистентном кэше (['offline','pending-ids']), что и припаркованные мутации, а scope 'journal' персистится вместе с ними. Если buster начнёт сохранять мутации через релиз, нужно сохранять и эту query, иначе правка, стоящая за уже отправленным созданием, потеряет строку. Hydrate подмешивает defaults по mutationKey, поэтому старые мутации без scope встанут в очередь, если ключи не менять.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-03T15:08:38Z

---

Вне скоупа: assets/offline.ts и goals/offline.ts в комментариях ссылаются на TASK-036 как на будущий «общий дом» для офлайн-правок. Механизм теперь есть (JOURNAL_SCOPE, pending-ids, goneIsDone), но запись оценки актива офлайн не подключена — критериями TASK-036 не покрыта. Предлагаю follow-up и обновить эти комментарии.

---

author: @claude
created: 2026-12-03T15:08:38Z

---

Вне скоупа: припаркованная запись, которую сервер отклонил при replay (после перезапуска), откатывается молча — человек не узнаёт, что его правка/создание не прошли. Так было и у созданий фазы 3. ux-patterns (Notification) советует для отказа отдельный, не исчезающий сразу сигнал. Предлагаю follow-up.

---

author: @claude
created: 2026-12-03T15:08:39Z

---

Вне скоупа (pre-existing, нашёл money-invariants): assertOwner(null, null) пропускает запись, сделанную без сессии; API ответит 401, данных не раскрывает. И onError у RECORD_BALANCE_KEY и UPDATE_ACCOUNT_KEY восстанавливает снимок даже при ForeignWriteError (в отличие от create inflow и новых записей) — снимок может быть чужим. Не трогал.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Правка и удаление Inflow, перевода и записи баланса теперь паркуются офлайн и уходят при связи, как раньше только создания.

Что сделано (apps/web, API не менялся — решение владельца, вариант A, ADR 0008):
- Шесть новых mutationKey в mutation-defaults модулей, экспорт через offline.ts, регистрация существующими register*Mutations; main.ts и replayOfflineMutations не менялись.
- Одна очередь `journal` (TanStack scope) для всех девяти записей журнала: по одной, в порядке совершения, и вживую, и при replay.
- Временные id: оптимистичная строка Inflow — pending-<Idempotency-Key>; связь с настоящим id хранится в персистентном кэше запросов, правка разрешает id при отправке, при отказанном создании правка не уходит (UnsentRowError).
- Повтор: PATCH безвреден (use cases API задают состояние), 404 на DELETE считается «уже удалено» (goneIsDone).
- Оптимизм и откат на Decimal: Inflow переезжает между списками и сдвигает баланс на разницу зачисления, перевод — оба баланса с сохранением комиссии, запись баланса — журнал и счёт. Refetch ждёт, пока очередь опустеет.
- settledOrParked: parked = paused и нет сети (запись, ждущая очереди онлайн, не parked); исправлен скрытый ReferenceError при isPaused=true в момент вызова. pendingUnlessParked держит форму занятой, пока запись ждёт очереди.
- Листы закрываются с тостом при припаркованной правке и удалении; новая строка offline.deleted.

Проверка: bun run lint и typecheck — 5/5; bun run test — contracts 52, api 300, ui 361, domain 132, web 600 (94 файла), всё зелёное. Новые тесты: offline-queue (9), journal-offline (23), journal-optimistic (12), journal-composables (12), journal-sheets-offline (6). Мутационные пробы (scope, sentIdOf, goneIsDone, онлайн-условие, пропуск UnsentRowError, комиссия, standingOf) ловятся тестами. Живая проверка в браузере против локального API: создание + правка + удаление офлайн, вкладка закрыта, новая вкладка онлайн — на сервере ровно один Inflow 1200, баланс 100 → 1300, удалённый ушёл. money-invariants — нарушений нет; impeccable detector — 0 находок.

Риски и follow-up (комментарии в задаче): офлайн-оценка актива не подключена; отказ сервера при replay откатывается молча; pre-existing assertOwner(null, null) и откат снимка при ForeignWriteError у record balance / update account. Для TASK-067: карту pending-id нужно сохранять вместе с припаркованными мутациями, scope и ключи мутаций должны оставаться стабильными.
<!-- SECTION:FINAL_SUMMARY:END -->
