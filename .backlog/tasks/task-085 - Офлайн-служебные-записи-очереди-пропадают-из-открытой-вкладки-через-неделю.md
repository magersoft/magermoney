---
id: TASK-085
title: 'Офлайн: служебные записи очереди пропадают из открытой вкладки через неделю'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T20:07:06Z'
updated_date: '2026-12-03T20:13:30Z'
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
- [x] #1 Запросы под ["offline"] не удаляются сборщиком TanStack, сколько бы ни была открыта вкладка
- [x] #2 Выход из аккаунта и вход другого по-прежнему очищают их по правилам ADR 0011
- [x] #3 Тест воспроизводит открытую вкладку дольше gcTime
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Сверка: Context7 (TanStack Query v5) + исходник query-core 5.102.8. Query получает gcTime в конструкторе из client.defaultQueryOptions = defaultOptions.queries + getQueryDefaults(queryKey); там же scheduleGc. Гидрация строит запрос через тот же queryCache.build. isValidTimeout(Infinity) = false, то есть таймер сборки не ставится. updateGcTime берёт Math.max, поэтому дефолты нужно зарегистрировать до гидрации и до первого setQueryData.
2. RED: test/offline-state-lifetime.test.ts на синглтоне queryClient из app/query.ts, фейковые таймеры. Pending ids, owner и unsaved, заведённые через setQueryData и через hydrate (как из IndexedDB), без подписчиков; через WEEK_MS + 1 они на месте. Позитивный контроль: обычный кэшированный ответ на том же клиенте за то же время собирается.
3. GREEN: одна строка в app/query.ts сразу после new QueryClient: queryClient.setQueryDefaults(OFFLINE_KEY, { gcTime: Infinity }).
4. ADR 0011 в том же тесте: claimCache другим пользователем убирает pending ids и чужие unsaved и меняет owner; queryClient.clear() (выход) убирает всё под ['offline'].
5. Строка в ADR 0013 (Consequences). lint/typecheck/test по apps/web, money-invariants, коммит через /git-commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Сверка с документацией: Context7 /tanstack/query (v5) — setQueryData создаёт запрос с дефолтным gcTime; gcTime: Infinity отключает сборку. Исходник query-core 5.102.8: Query берёт options из client.defaultQueryOptions (defaultOptions.queries + getQueryDefaults(queryKey) по префиксу ключа) и в конструкторе вызывает scheduleGc; isValidTimeout(Infinity) = false, таймер не ставится. hydrate восстанавливает запрос через тот же queryCache.build, так что дефолты действуют и на записи, пришедшие из IndexedDB. updateGcTime берёт Math.max, поэтому регистрация стоит сразу после new QueryClient, до восстановления.

RED (test/offline-state-lifetime.test.ts, синглтон queryClient, фейковые таймеры, вкладка открыта gcTime + 1 мс): 7 из 9 тестов красные. На каждом из трёх ключей (pending ids, owner, unsaved), как через setQueryData, так и через dehydrate/hydrate, тест падает на своём утверждении «expected undefined to deeply equal …». Позитивный контроль (ответ [accounts, list] без подписчиков собран) проходит в каждом. Ещё один красный тест: «тот же человек входит снова», claimCache вернул true вместо false, потому что без owner кэш считается ничьим. Два зелёных: выход и вход другого очищают.
GREEN: queryClient.setQueryDefaults(OFFLINE_KEY, { gcTime: Infinity }) в app/query.ts. 9/9.

ux-patterns: задача не трогает UI (только настройка кэша), паттерн не применим; /frontend-design, /impeccable, /animate, /humanize-text не нужны по той же причине.
Точно так же проверка не применима к фоновому stderr в AssetsSegment/SavingsPage при полном прогоне: «Failed to fetch dynamically imported module». Без правки и без нового теста он тоже есть (112 файлов, 856 тестов, все зелёные), так что к задаче он не относится.

Проверено: test/offline-state-lifetime.test.ts 9/9. Без строки setQueryDefaults 7 красных; агент money-invariants независимо повторил эту мутацию и получил те же 7. bunx turbo run lint typecheck test --filter=@magermoney/web: 4/4 задачи, 113 файлов, 865 тестов. money-invariants: нарушений нет, все пути удаления (claimCache, sign-out) работают напрямую и от gcTime не зависят; в логах сумм, email и токенов нет. Коммит 048e5e1.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-03T20:12:15Z

---

За рамками задачи, не чинил: при полном прогоне vitest в apps/web (turbo или bunx vitest run) в stderr тестов AssetsSegment и SavingsPage («shows an error rather than an empty list…») появляется «Error: Failed to fetch dynamically imported module». Оно есть и на main без правок TASK-085. В отдельном прогоне этих двух файлов его нет, похоже на гонку динамического импорта асинхронного компонента под нагрузкой. Тесты зелёные; это шум, но он может спрятать настоящее предупреждение.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Служебные записи офлайн-очереди (pending ids, владелец кэша, список несохранённых) больше не пропадают из вкладки, открытой дольше gcTime.

- Причина: у запросов под ['offline'] нет подписчиков, поэтому TanStack удалял их через gcTime (неделя) после создания или гидрации. Следующее сохранение уносило их из IndexedDB, после чего claimCache считал кэш ничьим, а правка, стоящая за create, теряла pending id.
- Исправление: в app/query.ts сразу после new QueryClient добавлена строка queryClient.setQueryDefaults(OFFLINE_KEY, { gcTime: Infinity }). По исходнику query-core 5.102.8 дефолты по префиксу ключа попадают в конструктор Query и при setQueryData, и при hydrate; Infinity не ставит таймер сборки. Регистрация стоит до восстановления, потому что updateGcTime берёт максимум.
- Явный выход (queryClient.clear) и claimCache другим пользователем по-прежнему их убирают (ADR 0011): удаляют напрямую, без сборщика.
- ADR 0013, Consequences: одна строка.
- Тест: test/offline-state-lifetime.test.ts, синглтон queryClient, фейковые таймеры, gcTime + 1 мс; три ключа × (записаны во вкладке | восстановлены с устройства) плюс позитивный контроль на обычном ответе и ADR 0011 после долгой вкладки. На старом коде 7 из 9 красные.
- Проверено: lint, typecheck, test apps/web зелёные (865 тестов), money-invariants без нарушений.
- Риски: держать эти три записи в памяти без ограничения дёшево, они небольшие. Шум stderr в AssetsSegment/SavingsPage был и до правки, вынесен в комментарий.
<!-- SECTION:FINAL_SUMMARY:END -->
