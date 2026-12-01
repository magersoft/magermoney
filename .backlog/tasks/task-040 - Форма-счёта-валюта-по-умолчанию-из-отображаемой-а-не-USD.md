---
id: TASK-040
title: 'Форма счёта: валюта по умолчанию из отображаемой, а не USD'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-19T13:25:00Z'
updated_date: '2026-12-01T15:52:46Z'
labels:
  - tech-debt
  - web
dependencies: []
references:
  - docs/discovery/phase-3-execution-ledger.md
type: chore
ordinal: 38000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up финального ревью фазы 3. Формы расхода и источника дохода открывают новую строку в отображаемой валюте (useDisplayCurrency из @/modules/rates) с откатом на первую валюту из /currencies. AccountFormPage остался единственным, кто жёстко подставляет USD: в фазе 2 ему нечего было зеркалить. Для человека, который живёт в рублях или евро, это лишнее переключение в каждой форме счёта.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Новая форма счёта открывается в отображаемой валюте
- [ ] #2 Пока список валют и профиль не пришли, поле следует за ними; после ручного выбора значение больше не меняется
- [ ] #3 Правка счёта по-прежнему показывает валюту самого счёта
- [ ] #4 Тест покрывает значение по умолчанию и ручной выбор
<!-- AC:END -->
