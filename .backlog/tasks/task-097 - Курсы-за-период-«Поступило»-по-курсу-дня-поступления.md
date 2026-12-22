---
id: TASK-097
title: 'Курсы за период: «Поступило» по курсу дня поступления'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-22T08:57:56Z'
updated_date: '2026-12-22T09:27:51Z'
labels:
  - phase-5
  - domain
  - api
  - web
milestone: m-1
dependencies:
  - TASK-030
documentation:
  - docs/superpowers/specs/2026-12-05-phase-5-month-close-design.md
  - docs/superpowers/plans/2026-12-05-phase-5-month-close.md
type: feature
ordinal: 95000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
«Поступило» на Главной пересчитывает прошлые поступления по сегодняшним курсам, поэтому сумма за уже прошедшие дни меняется вместе с курсом. Итоги месяца в фазе 5 сравнивают поступления с отложенным, и та же неточность испортила бы их. Курсы по дням в базе уже копятся, но получить их за период нельзя.

Первая задача фазы 5, от неё зависят расчёт месяца и закрытие. План: задачи 1–4.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Поступление пересчитывается по курсу дня поступления; если у него записан фактический курс к доллару, берётся он
- [x] #2 «Поступило» на Главной за этот и прошлый месяц складывается из пересчётов по дням
- [x] #3 Поступление, для валюты которого нет курса на его день, попадает в список непересчитанных и не считается нулём
- [x] #4 GET /rates/history отдаёт курсы периода и последнюю запись перед ним по каждой валюте и источнику; чужие ручные курсы не видны; период длиннее 400 дней и начало позже конца дают 400
- [x] #5 Правило выбора курса одно на домен и API: новейшая дата не позже нужной, в один день ручной курс важнее загруженного; GET /rates?date= отвечает как раньше
- [x] #6 Главная проверена в браузере на 360 и 1280 px в светлой и тёмной теме
- [x] #7 bun run lint, bun run typecheck и bun run test проходят, покрытие packages/domain 100 %
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Шаги 1–4 плана фазы 5, по порядку, каждый — TDD и свой коммит.

1. Домен (план, задача 1): packages/domain/src/rate-history.ts — pickRatesOn(rows, date) (новейшая дата не позже нужной; в один день manual важнее api) и RateHistory.tableOn(date). Юнит-тесты + property-тест (не больше строки на base, дата ≤ d, нет более нового или равного manual кандидата; tableOn согласуется с pickRatesOn). Покрытие 100 %.
2. Домен (задача 2): inflowValue(inflow, history, display) — realisedRateToUsd, если есть, иначе курс дня поступления; нет курса → RateMissingError. inflowsVsPlan получает history: received через inflowValue, expected по сегодняшней таблице; непересчитанное поступление — в unconvertible (kind inflow). Докблок без «historical conversion is phase 5».
3. API (задача 3): сначала тест, что GET /rates?date= отвечает как раньше; pickLatest делегирует pickRatesOn. RateRepository.history(from, to, userId): строки периода + по (base, source) последняя строка до from, только общие и свои ручные. Use case getRateHistory: from > to → 400 VALIDATION, период > 400 дней (включительно) → 400 range_too_long (daysBetween из calendar.ts). Маршрут GET /rates/history под requireUser, RateHistoryQuerySchema в contracts и OpenAPI. Интеграционный тест pg-репозитория на своём префиксе. Ключ сообщения range_too_long в web. Миграция не нужна: rates_date_idx покрывает диапазон. money-invariants перед коммитом.
4. Web (задача 4): ratesApi.history, useRateHistory(from, to) (ключ ['rates','history',from,to], выключен при from = null). buildDashboard принимает history и считает «Поступило» за этот и прошлый месяц через inflowsVsPlan с history; непересчитанные поступления обоих месяцев называются под плиткой. use-dashboard запрашивает историю за то же окно, что и поступления; пока история грузится — скелетон, как сейчас; если она не пришла (ошибка/офлайн без кэша) — пустая история, и поступления уходят в список непересчитанных, а не в ноль (спека §6 Failure states). Тесты use-rate-history, dashboard-received, DashboardPage. build web, браузер 360/1280 светлая/тёмная с поступлением без курса на его день, /impeccable.
5. Леджер docs/discovery/phase-5-execution-ledger.md (## TASK-097) — решения, где план расходится с кодом. lint/typecheck/test целиком (затронуты packages/*), финализация задачи, письмо координатору.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Шаг 1 (faae9b1): pickRatesOn + RateHistory в packages/domain/src/rate-history.ts. RED после заглушек — каждый тест падал на своём утверждении; 5 мутантов правила (граница дня, тай-брейк manual/api, порядок) убиты. Покрытие домена 100 %.
Шаг 3 (72b42c1): GET /rates/history, pickLatest заменён на pickRatesOn. Поведение GET /rates?date= закреплено тестом всего ответа до переноса (зелёный до и после). Мутанты: без requireUser, off-by-one на 400, без проверки from > to, без pick на /rates, без сортировки — все убиты. Интеграционный тест pg history прогнан на общей базе только ручными курсами двух пользователей t097-…, после — 0 пользователей t097 и 0 строк до 1991; 3 мутанта SQL убиты. money-invariants по домену и API: нарушений нет.
Шаг 2 реализован, но коммитится вместе с шагом 4: у inflowsVsPlan один вызывающий (buildDashboard), и отдельный доменный коммит оставил бы typecheck web красным.

Шаг 4 (web): useRateHistory (ключ ['rates','history',from,to], пока from = null — не запрашивает), buildDashboard принимает history, у модели появилось incomeUnconvertible. RED подтверждён: use-rate-history падал на утверждениях, dashboard-received — на отсутствии history в inflowsVsPlan. Мутанты убиты: курс «сегодня» для всех поступлений (плитка 240 вместо 230), история без запасного пустого варианта, старая привязка списка, без поступлений прошлого месяца, с повтором источников прошлого месяца.
Живая проверка: свой API на 3011 и web на 5181 (--strictPort), свой Playwright с Chrome for Testing из кэша. Пользователь t097-home-…, поступления EUR и RUB в декабре, EUR и KZT в ноябре; у KZT нет курса до 1 декабря. Запрос /rates/history?from=2026-11-01&to=2026-12-31. Плитка «Поступило» считает по курсам своих дней, рост +32 % к ноябрю. Под плиткой: «Нет курса для: Заказ из Алматы…», в ноль это поступление не превратилось. Проверено на 360 и 1280 px, в светлой и тёмной теме, ошибок в консоли нет: единственный 404 при первом холодном запуске повторно не воспроизвёлся. Тестовый пользователь удалён (каскад, 0 сирот). Курсы в общую базу не писались: валюты подключены прямо в user_currencies, без прогрева курса.
/impeccable audit: новой разметки нет, меняется только содержимое списка под плиткой. impeccable detect по двум .vue дал [] (положительный контроль на пробном файле срабатывает), имена в заметке не повторяются (Set). ux-patterns: pattern_advisor рекомендаций не дал; check_accessibility по разметке плитки замечаний не нашёл (статическая эвристика). Контраст заметки уже закрыт AA-тестами DashboardPage в обеих темах. Новых строк в интерфейсе нет, поэтому humanize-text не понадобился.

Отклонение от плана: шаги 2 и 4 ушли одним коммитом ff9ff33 (причина выше и в docs/discovery/phase-5-execution-ledger.md, раздел TASK-097). pickLatest не делегирует, а удалён: /rates вызывает pickRatesOn напрямую.
Итоговые проверки по всему репозиторию: bun run lint — exit 0 (5/5); bun run typecheck — exit 0 (5/5); bun run test — exit 0: contracts 52, domain 154, ui 617, web 1010, api 307. Покрытие packages/domain: statements 365/365, branches 174/174, functions 106/106, lines 318/318. bunx turbo run build --filter=@magermoney/web собирается. money-invariants по диффу шагов 2+4 нарушений не нашёл.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-22T09:17:25Z

---

Вне скоупа: IsoDateSchema (packages/contracts/src/common.ts) проверяет только форму даты, поэтому GET /rates/history?from=2026-02-30 (и старый GET /rates?date=2026-02-30) дойдёт до Postgres и вернёт 500, а не 400 VALIDATION; daysBetween при этом молча перекатывает дату на 2 марта. Схема общая и до этой задачи была такой же — не чинил.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
«Поступило» на Главной теперь считается по курсу дня поступления, а не по сегодняшнему.

Что изменилось:
- Домен: pickRatesOn — одно правило выбора курса (новейшая дата не позже нужной, в один день ручной важнее загруженного), RateHistory.tableOn(day), inflowValue (записанный курс к доллару, если есть; в своей валюте — своя сумма). inflowsVsPlan получает history: полученное — по дням, ожидаемое — по сегодняшним курсам; поступление без курса на свой день попадает в unconvertible, а не в ноль.
- API: GET /rates/history?from&to — курсы периода и последняя запись перед ним по валюте и источнику, только общие и свои ручные; больше 400 дней — 400 range_too_long, from > to — 400 VALIDATION. GET /rates тоже идёт через pickRatesOn, ответ закреплён тестом, написанным до переноса.
- Web: useRateHistory; Главная берёт историю за два месяца, которые показывает. Под плиткой перечисляются поступления без курса, в том числе прошлого месяца. Неудачная или офлайновая история считается пустой, и экран не пропадает.

Проверка: TDD на каждом шаге, мутанты убиты, интеграционный тест pg history на своём префиксе. Главная проверена в браузере на 360 и 1280 px, в светлой и тёмной теме, с KZT-поступлением без курса на его день. Lint, typecheck и test зелёные, покрытие домена 100 %.

Решения — в docs/discovery/phase-5-execution-ledger.md (TASK-097). Вне скоупа и в комментарии к задаче: IsoDateSchema пропускает несуществующие даты (500 вместо 400).
<!-- SECTION:FINAL_SUMMARY:END -->
