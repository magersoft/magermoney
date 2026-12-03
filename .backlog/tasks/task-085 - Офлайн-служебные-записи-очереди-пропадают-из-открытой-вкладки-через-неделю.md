---
id: TASK-085
title: 'Офлайн: служебные записи очереди пропадают из открытой вкладки через неделю'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T20:07:06Z'
updated_date: '2026-12-03T20:09:18Z'
labels:
  - web
  - offline
dependencies: []
references:
  - docs/adr/0013-parked-writes-are-saved-at-once-and-outlive-the-cache-age.md
priority: low
type: bug
ordinal: 83000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-078. Запросы под ключом ["offline"] (карта pending-id, отметка владельца кэша из ADR 0011) хранят то, что нельзя получить с сервера заново, но без подписчиков TanStack удаляет их по gcTime, а он у запросов неделя. Если вкладка открыта дольше недели, сборщик уносит их из кэша, и следующее сохранение уносит их из IndexedDB. Без карты pending-id правка, стоящая в очереди за созданием, не найдёт свою строку; без отметки владельца следующий вход посчитает кэш ничьим и сбросит ответы (ADR 0011).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Запросы под ["offline"] не удаляются сборщиком TanStack, сколько бы ни была открыта вкладка
- [ ] #2 Выход из аккаунта и вход другого по-прежнему очищают их по правилам ADR 0011
- [ ] #3 Тест воспроизводит открытую вкладку дольше gcTime
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Сверка: Context7 (TanStack Query v5) + исходник query-core 5.102.8. Query получает gcTime в конструкторе из client.defaultQueryOptions = defaultOptions.queries + getQueryDefaults(queryKey); там же scheduleGc. Гидрация строит запрос через тот же queryCache.build. isValidTimeout(Infinity) = false, то есть таймер сборки не ставится. updateGcTime берёт Math.max, поэтому дефолты нужно зарегистрировать до гидрации и до первого setQueryData.
2. RED: test/offline-state-lifetime.test.ts на синглтоне queryClient из app/query.ts, фейковые таймеры. Pending ids, owner и unsaved, заведённые через setQueryData и через hydrate (как из IndexedDB), без подписчиков; через WEEK_MS + 1 они на месте. Позитивный контроль: обычный кэшированный ответ на том же клиенте за то же время собирается.
3. GREEN: одна строка в app/query.ts сразу после new QueryClient: queryClient.setQueryDefaults(OFFLINE_KEY, { gcTime: Infinity }).
4. ADR 0011 в том же тесте: claimCache другим пользователем убирает pending ids и чужие unsaved и меняет owner; queryClient.clear() (выход) убирает всё под ['offline'].
5. Строка в ADR 0013 (Consequences). lint/typecheck/test по apps/web, money-invariants, коммит через /git-commit.
<!-- SECTION:PLAN:END -->
