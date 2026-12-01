---
id: TASK-037
title: 'Главная и Счета: вечный скелетон, когда курсы так и не пришли'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-19T13:24:00Z'
updated_date: '2026-12-01T19:33:36Z'
labels:
  - tech-debt
  - web
dependencies: []
references:
  - docs/discovery/phase-3-execution-ledger.md
type: bug
ordinal: 35000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up после финального ревью фазы 3. Главная показывает скелетоны, пока buildDashboard возвращает undefined, а это одинаково означает и «курсы ещё едут», и «курсы не приедут вовсе» — при первом холодном запуске офлайн экран остаётся скелетоном навсегда. AccountsPage ведёт себя так же с фазы 2. В ревью половину уже закрыли: у useDashboard появились isError и RouteError, но случай «запрос не упал, данных нет» не покрыт. Ledger просит делать это одной правкой на оба экрана.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Экран отличает «данные ещё грузятся» от «данных нет и не будет» и во втором случае показывает состояние с действием, а не скелетон
- [ ] #2 Правка покрывает и Главную, и экран Счетов
- [ ] #3 Офлайн первый холодный запуск показывает внятное состояние, а не бесконечную загрузку
- [ ] #4 Тесты покрывают оба экрана в случае неприходящих курсов
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Причина: queries.networkMode=offlineFirst. Запрос без кэша офлайн делает одну попытку и уходит в паузу (status=pending, fetchStatus=paused): isLoading=false, isError=false, данных нет. Экран рисует скелетон на !model и ждёт вечно. То же бывает онлайн, если всё ответило, а модель не собирается (нет валюты в реестре, пустой реестр).
2. shared/query/screen-state.ts: чистая screenState({ ready, failed, settled, online }) -> ready | loading | failed | offline | missing и композабл useQueriesSettled(): ничего не грузится (useIsFetching) и кэш не восстанавливается (client.isRestoring); плюс реактивный online из onlineManager. Решение «больше ничего не приедет» берём из состояния кэша запросов, а не из перечня ключей, поэтому чужие композаблы не трогаем. Владение помощником согласую с координатором.
3. TDD: юнит-тесты screenState; затем падающие экранные тесты DashboardPage и AccountsPage — офлайн холодный старт без кэша, курсы так и не пришли при остальных данных, онлайн-всё ответило-модели нет, и самовосстановление при возвращении сети.
4. DashboardPage: ветки failed (как было) / offline / missing — состояние с действием (обновить экран: курсы + все списки, как pull-to-refresh), скелетон только на loading.
5. AccountsPage: те же ветки; там сейчас нет даже ошибки — добавить failed с повтором, offline и missing вместо скелетона стопки и итога.
6. Копирайт ru/en через humanize-text, разметка через frontend-design, сверка с ux-patterns, полировка impeccable.
7. lint / typecheck / test по apps/web, money-invariants перед коммитом, коммиты через git-commit.

Уточнение по ходу: screenState получает ещё вид ошибки (none/network/server). Ошибка сети — это offline, отказ сервера — failed. Упавший запрос под экраном (валюты, профиль) учитывается, только когда больше ничего не грузится и данных нет. «Попробовать снова» перезагружает все активные запросы (useScreenRefresh без шага), «Обновить курсы» — то же, что жест обновления.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Координатор согласовал: общий помощник apps/web/src/shared/query/screen-state.ts заводит эта ветка (TASK-043 хватает isError из useAccountBalances).
Находка: onlineManager в TanStack v5 при старте считает, что сеть есть (#online = true), а событие offline при загрузке не приходит. Поэтому настоящий холодный старт офлайн кончается не паузой, а ошибкой TypeError после повтора: Главная показывала «Не получилось загрузить главную», Счета — вечный скелетон (isError там не читался). Пауза (fetchStatus=paused) бывает, когда сеть пропала уже во время работы. Поэтому screenState отличает ошибку сети (запрос не дошёл до API, isNetworkFailure) от отказа сервера: первая — состояние offline, вторая — failed.
Ещё: экран называет только свои списки (useCapitalSummary, useDashboard), но модель держится и на запросах под ними — списке валют и профиле. Если упал такой запрос, это failed/offline, а не missing; учитывается, только когда ничего больше не грузится и данных нет.
Готово: screenState + 14 юнит-тестов, мутационная проверка (4 мутации, каждую ловит нужный тест). Экранные тесты на оба экрана красные: 13 штук.

Остановлено по лимиту, НЕ закоммичено (всё в рабочем дереве task-037). Сделано: useScreenState в shared/query/screen-state.ts; shared/layout/ScreenNotice.vue; строки ru/en (dashboard.offline/missing, accounts.error/offline/missing); подключено к useDashboard + DashboardPage (22/22 зелёные) и AccountsPage. Осталось: 1) красный тест AccountsPage «says the total cannot be made when everything answered and the rates are unusable» — разобрать; 2) прогнать bun run lint / typecheck / test по apps/web; 3) /impeccable по затронутому UI, агент money-invariants; 4) коммиты через /git-commit; 5) финализация задачи и merge_ready координатору. ux-patterns (empty-states, skeleton): тон и вежливость у каждого исхода свои (alert для ошибки, status для офлайна и missing), сообщение на месте контента, состояния устроены одинаково, у каждого есть следующий шаг.

Продолжено после лимита. Красный тест Счетов: фикстура профиля в AccountsPage.test.ts имела id 'u', контракт (z.uuid) отвергал /me, и профиль падал во всех тестах Счетов. Новое правило увидело этот упавший запрос и показало failed. Фикстуру заменил на uuid.
Коммиты: 83d30d7 (помощник + 14 юнит-тестов), e35a884 (оба экрана, ScreenNotice, строки, экранные тесты). По просьбе координатора влил локальный main (af7ba72), конфликтов нет, строки обеих локалей на месте.
Проверка после слияния: bunx turbo run lint typecheck test --force --continue — Tasks 16 successful, 16 total; web 86 файлов / 480 тестов, api 276, ui 361, domain 132, contracts 52.
Живая проверка: свой vite на 5174 и свой Playwright (service worker заблокирован, отдельный контекст на каждый снимок, API подменён синтетикой, сессия поддельная, реальных пользователей и данных нет). Все 14 состояний найдены: Главная и Счета × offline / missing / failed, телефон 390 и широкое окно 1280, офлайн ещё и в тёмной теме. Офлайн при настоящем холодном старте (API недоступен) показывает «Нет связи», а не скелетон. Кнопка 44 px на сенсорном вводе, 36 px на мыши, как у RouteError.
impeccable: детектор по трём файлам — 0 находок. Аудит по снимкам: токены и контраст в обеих темах в порядке, сообщение стоит на месте контента, правок не потребовалось.
<!-- SECTION:NOTES:END -->
