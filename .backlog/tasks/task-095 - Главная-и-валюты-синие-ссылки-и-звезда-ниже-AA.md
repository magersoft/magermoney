---
id: TASK-095
title: 'Главная и валюты: синие ссылки и звезда ниже AA'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T21:24:10Z'
updated_date: '2026-12-03T21:25:01Z'
labels:
  - web
  - a11y
dependencies: []
references:
  - docs/design/direction.md
priority: medium
type: bug
ordinal: 93000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-092 (комментарий в TASK-092). Текстовые ссылки на главной с классом text-primary (dashboard/ui/UpcomingBlock.vue:72, AccountsStripBlock.vue:58, TotalBalanceBlock.vue:115, MonthPlanDonut.vue:63) дают 4,40:1 на светлом полотне и 2,71–3,61 в тёмной теме; нужно 4,5:1 (WCAG 1.4.3). Звезда главной валюты в CurrenciesPage.vue:304 (text-primary, значок) в тёмной теме даёт 3,17 на карточке и 2,71 на шите; нужно 3:1 (WCAG 1.4.11). Это тот же дефект, что TASK-092 исправила у кнопки-ссылки: text-primary — цвет заливки, а не текста.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Текстовые ссылки главной дают не меньше 4,5:1 на всех своих фонах в обеих темах
- [ ] #2 Звезда главной валюты даёт не меньше 3:1 на карточке и на шите в обеих темах
- [ ] #3 В apps/web не остаётся текста или значков на голой поверхности с цветом text-primary
- [ ] #4 Тест фиксирует цвет ссылок и звезды
<!-- AC:END -->
