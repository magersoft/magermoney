---
id: TASK-086
title: 'Смена аккаунта при открытом экране: экран может показывать данные прежнего'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T20:07:54Z'
updated_date: '2026-12-03T20:26:00Z'
labels:
  - web
  - auth
dependencies:
  - TASK-081
references:
  - docs/adr/0011-a-lapsed-session-keeps-the-device.md
  - docs/adr/0014-a-write-travels-only-under-its-owners-token.md
priority: medium
type: bug
ordinal: 84000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашли агенты TASK-079 и TASK-081, проверено чтением кода. Когда вкладка узнаёт, что на устройстве вошёл другой аккаунт (store.follow при чтении токена или вход в другой вкладке), минуя состояние «никто не вошёл», claimCache убирает запросы прежнего аккаунта из кэша (ADR 0011). Но наблюдатели уже открытого экрана могут держать данные A, пока экран не перерисуют или не уведут. Переход на вход из TASK-081 срабатывает только при окончании сессии, не при смене A→B. Это касается общего устройства, где люди входят по очереди.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 После смены аккаунта A→B при открытом экране на нём не остаётся данных A: экран показывает данные B или уходит туда, где их нет
- [ ] #2 Записи A, стоящие в очереди, не отправляются под B (ADR 0014) и не показываются B
- [ ] #3 Тест воспроизводит смену аккаунта при открытом экране
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Воспроизведение (test/account-switch-on-open-screen.test.ts, черновой REPRO). Приложение собрано как в main.ts: настоящие session store, startRouting/followSession, bindCacheToSession, createApiClient; заглушки только у SDK и API. Экран /accounts со списком из useQuery, полем черновика и открытой «шторкой». Смена A→B двумя путями: событие SDK SIGNED_IN(B) и чтение токена B при следующем запросе (follow, ADR 0014). Оба раза после смены: маршрут /accounts, список «Счёт A», черновик «черновик A», шторка «Счёт A». Запросов за весь тест 1: даже фокус и invalidateQueries ничего не перезапрашивают.
Почему: claimCache делает removeQueries. Наблюдатели TanStack уже смонтированного экрана держат свой удалённый Query и его последний результат; кэш их больше не знает, поэтому ни фокус, ни invalidate/refetchQueries до них не доходят. followSession реагирует только на lapsed (кто-то → никто) и на вход при открытом sign-in, а A→B без «никого» не трогает ни маршрут, ни дерево компонентов.
Что ещё держит данные A вне экрана (App.vue, вне RouterView): ProfileAvatar (запрос профиля A), CurrencySwitch/useDisplayCurrency (синглтон сбрасывается в forgetPreviousAccount, но экземпляр в App.vue уже создан), QuickActions/OperationSheet (полузаполненная операция живёт между экранами, quickOpen в App.vue), UnsavedNotice (список фильтруется claimCache через setQueryData, этот обновится).
Модульное состояние, проверено grep: theme (на устройство, не аккаунта), display currency instance (onAccountChange), supabase client, sign-out channel. Черновиков форм в localStorage/sessionStorage нет.
<!-- SECTION:NOTES:END -->
