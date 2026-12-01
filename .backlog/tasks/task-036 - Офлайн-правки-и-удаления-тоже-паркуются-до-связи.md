---
id: TASK-036
title: 'Офлайн: правки и удаления тоже паркуются до связи'
status: To Do
assignee: []
created_date: '2026-09-19T13:24:00Z'
updated_date: '2026-12-01T20:27:26Z'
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
- [ ] #1 Правка и удаление Inflow, перевода и записи баланса паркуются офлайн и проигрываются при связи
- [ ] #2 Оптимистичное состояние отражает правку и удаление, откат работает при отказе сервера
- [ ] #3 Порядок операций сохраняется: правка после создания не обгоняет создание
- [ ] #4 Тесты офлайн-мутаций покрывают правку и удаление
<!-- AC:END -->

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
<!-- SECTION:NOTES:END -->
