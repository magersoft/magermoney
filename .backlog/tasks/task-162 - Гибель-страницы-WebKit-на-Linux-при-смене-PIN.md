---
id: TASK-162
title: Гибель страницы WebKit на Linux при смене PIN
status: Done
assignee: []
created_date: '2026-12-28T03:32:57Z'
updated_date: '2026-12-28T05:03:10Z'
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
- [x] #1 Есть ответ, виноват наш код или WebKit, либо записано, что исключено, что осталось и что делать дальше
- [x] #2 Стек снят вместе с событием `crash`, а не при остановке контейнера
- [x] #3 Сценарий сокращён: смена PIN без остального приложения и отдельно криптография, которую она вызывает
- [x] #4 Проверена соседняя версия WebKit из Playwright без смены версии в проекте
- [x] #5 Повторы, пропуски и увеличенные ожидания ради зелёного CI не добавлены
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Снять стек по событию `crash` и сравнить его с открытым отчётом Playwright #42637.
2. Минимальные страницы: публичный пример, `animate-in` с `filter` и без него, только PBKDF2, одна форма `PinChange`.
3. То же приложение на WebKit из Playwright 1.64.1 и на 1.63.0 без `filter` в `enter`/`exit`.
4. Ответ и предложение для CI. Без повторов, пропусков и более долгих ожиданий.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Ответ: виноват движок. WebKit 26.6 (сборка 2359, Playwright 1.63.0) падает на анимации с `filter: blur(0)`: пустой фильтр Skia разыменовывается без проверки (Playwright #42637, WebKit 323720, исправлено). Такой `filter` есть в ключевых кадрах `enter`/`exit` из `tw-animate-css`.

Стек снят по событию `crash` и совпадает по адресу (`0x5fc7b2c`, arm64) со стеком публичного примера без нашего кода.

На 26.6: форма смены PIN отдельно 8 падений на 4790, десять строк с `animate-in` 13 на 7502, то же без `filter` 0 на 10029, только PBKDF2 0 на 2504. На WebKit 27.2 (Playwright 1.64.1): форма 0 на 4835, приложение 0 на 2500.

Не доказано: что каждое красное падение замка в CI от этого; какой именно элемент экрана роняет движок; поведение на iPhone.

Повторы, пропуски и более долгие ожидания не добавлены. Предложено координатору: обновить Playwright до 1.64.1 или новее и писать в отчёт e2e о гибели браузера. Без ответа не внедрено.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Виноват движок: WebKit 26.6 падает при отрисовке анимации с `filter: blur(0)`, в 27.2 это исправлено. Стек снят по событию `crash` и совпал с открытым отчётом Playwright #42637. Playwright обновлён в TASK-167.
<!-- SECTION:FINAL_SUMMARY:END -->
