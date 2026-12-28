---
id: TASK-162
title: Гибель страницы WebKit на Linux при смене PIN
status: In Progress
assignee: []
created_date: '2026-12-28T03:32:57Z'
updated_date: '2026-12-28T03:51:18Z'
labels:
  - ci
  - e2e
  - webkit
milestone: m-3
dependencies: []
references:
  - apps/web/src/modules/device-lock
priority: medium
type: spike
ordinal: 153000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
В репетиции третьего выпуска e2e падал в CI на разных сценариях замка, все в WebKit на Linux: `device-lock-controls` 295 и 360, `device-lock` 353, раньше `device-lock-controls` 39 на `56fe6371`. В контейнере страница гибнет при нажатии «Изменить PIN» примерно раз на 500 смен, одинаково на `4baba80e` и `13c4a27d`. Неясно, виноват наш код или движок, поэтому красный CI трудно читать. На работу не больше 90 минут.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Есть ответ, виноват наш код или WebKit, либо записано, что исключено, что осталось и что делать дальше
- [ ] #2 Стек снят вместе с событием `crash`, а не при остановке контейнера
- [ ] #3 Сценарий сокращён: смена PIN без остального приложения и отдельно криптография, которую она вызывает
- [ ] #4 Проверена соседняя версия WebKit из Playwright без смены версии в проекте
- [ ] #5 Повторы, пропуски и увеличенные ожидания ради зелёного CI не добавлены
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Снять стек по событию `crash` и сравнить его с открытым отчётом Playwright #42637.
2. Минимальные страницы: публичный пример, `animate-in` с `filter` и без него, только PBKDF2, одна форма `PinChange`.
3. То же приложение на WebKit из Playwright 1.64.1 и на 1.63.0 без `filter` в `enter`/`exit`.
4. Ответ и предложение для CI. Без повторов, пропусков и более долгих ожиданий.
<!-- SECTION:PLAN:END -->
