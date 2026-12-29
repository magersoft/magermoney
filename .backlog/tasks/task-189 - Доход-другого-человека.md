---
id: TASK-189
title: Доход другого человека учитывается отдельно
status: In Progress
assignee:
  - '@codex'
created_date: '2026-12-29T10:02:15Z'
labels: [domain, api, web]
dependencies: []
priority: high
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Доход другого человека записывают для истории по годам. Сейчас он увеличивает план и расходы, хотя денег на счетах от него не прибавляется.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Переключатель у источника действует на всю историю. Старые источники и записи очереди сохраняют смысл.
- [ ] #2 Источник и поступления видны с пометкой. В итогах года сначала свой доход, затем каждый отдельный источник и сумма вместе.
- [ ] #3 В личные расчёты отдельный доход не попадает. Снимки не меняются.
- [ ] #4 Нет основного источника и счёта для отдельного дохода. Сервер отказывает и при существующих зачислениях.
- [ ] #5 Домен, API, веб, типы, линт, стартовые файлы, оба движка Linux и снимки телефона.

<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->

Карта учёта по коду до изменений.

- Исключить в domain/plan-read-models (monthPlan, incomeFrom, остаток, upcomingEvents, inflowsVsPlan), income-source (выплаты и nextPayday, daysToPayday), expected-payout и close-reminder (в том числе owedPayouts, payoutsWithoutInflow).
- Исключить до разметки поступлений в outflows-to-date, включая неизвестную дату, валюту, поиск лишних денег и вопросов о выплате. Отсюда plan-progress, темп, «Свободно», сосуд. В dashboard/build-dashboard и use-dashboard исключить из зарплаты, календаря и напоминания. В проверке пустого профиля оставить.
- Исключить в plan/use-plan-summary через monthPlan, shared/money/plan-currencies и income/income-groups из общего дохода, групповых сумм и предупреждений о курсах. Оставить netMonthly одной строки, списки IncomeSegment, IncomeSourcePage, InflowRow, InflowSheet, onboarding, поиск и редактирование, очередь и проверки использования валют.
- Исключить в snapshots/use-close-preview и use-month-results на входе monthResult(s), до sideOfInflow и оценки rate-history. Это «Пришло», расходы, предупреждения unpriced, MonthTable, MonthBreakdown, CloseResultStep. use-savings-history и capital-history передают пустые поступления. Сохранено, переоценка, причины, savings-summary, results-view, доли целей и капитал уже зависят от остатков. Среднего дохода и цены часа нет.
- Включить в ResultsSegment отдельную разбивку фактических поступлений по календарным годам, по курсу на дату поступления. Не смешивать с годом накоплений.
- Исключить в API create-inflow из closedMonthOf. Уведомления InflowSheet, write-words и unsaved-writes не должны сообщать о росте расходов при позднем ответе. Отдельная запись в use-unsaved-inflow не скрывает вопрос о своей зарплате. Для ранних выплат TASK-185 на входе use-dashboard оставить только личные поступления.
- API income-sources и inflows, SQL income_sources и inflows хранят все записи. Исключить зачисление, основной и счёт по умолчанию. Сохранить проверки ссылок, валют, удаления, профиля, балансов и повтора записи. API snapshots и domain/snapshot замораживают остатки, курсы и план расходов без доходов. SQL доходы не складывает.
- Импорт scripts/import-sheet, import/{income-mapper,inflows-mapper,names,run} сохраняет всё, старые итоги берёт готовыми. Установку признака при переносе делает автор переноса отдельно.

<!-- SECTION:PLAN:END -->
