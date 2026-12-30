---
id: TASK-215
title: Валюта показа под заголовком
status: In Progress
assignee: ['@codex']
created_date: '2026-12-30T11:20:00Z'
labels: [web, design]
references: [docs/design/direction.md]
dependencies: []
priority: high
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Сменить валюту можно там, где виден результат пересчёта. Выбор сохраняется на устройстве. На Главной остаются флаги.

<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Под названием видны код и стрелка. В списке есть названия, отметка выбора и даты курсов. При одной валюте кнопки нет.
- [ ] #2 Охвачены /accounts, /accounts/:id, /transfers, /plan (три вкладки), /plan/income/:id, /goals (три вкладки), /goals/:id, /close, /results/:month и /settings/rates. На формах и на экранах без пересчёта, включая отдельный актив с исходными оценками, кнопки нет.
- [ ] #3 Суммы цели и отправленного перевода остаются в своей валюте. Рядом есть пересчёт в другую валюту. Пропущенные из-за курса расходы и бюджеты названы и на Главной.
- [ ] #4 Проверены клавиатура, две темы, крупный текст, скрытые суммы, работа без сети и размер сборки.

<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->

После объединения с TASK-216 заменить собственный переключатель экрана «Доход по годам» общим и проверить его в списке маршрутов.

<!-- SECTION:NOTES:END -->
