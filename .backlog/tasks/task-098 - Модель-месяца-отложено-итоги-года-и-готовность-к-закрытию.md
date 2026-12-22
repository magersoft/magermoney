---
id: TASK-098
title: 'Модель месяца: отложено, итоги года и готовность к закрытию'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-22T08:58:00Z'
updated_date: '2026-12-22T09:53:25Z'
labels:
  - phase-5
  - domain
milestone: m-1
dependencies:
  - TASK-097
references:
  - docs/adr/0019-month-close-is-manual-and-has-no-spends.md
  - CONTEXT.md
documentation:
  - docs/superpowers/specs/2026-12-05-phase-5-month-close-design.md
  - docs/superpowers/plans/2026-12-05-phase-5-month-close.md
type: feature
ordinal: 96000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Сейчас, сколько отложено за месяц, считает таблица владельца, и курсовые колебания сидят внутри этой цифры. В приложении отложенное и движение курсов должны быть отдельными строками, а отток денег — сравниваться с планом.

Здесь только чистые расчёты в packages/domain, без экранов и API: на них стоят хранение снимков, закрытие месяца и «Итоги». План: задачи 5–9.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Отложено плюс переоценка точно равно изменению капитала, оттоки точно равны поступлениям минус отложено; оба равенства закреплены property-тестами
- [x] #2 Период месяца идёт со дня после предыдущего закрытия по день закрытия включительно; подряд идущие закрытия не дают дыр и наложений, а два закрытия в один день дают пустой период без ошибки
- [x] #3 Закрыть можно только месяц, следующий за последним снимком, и только когда он закончился; без снимков — прошлый месяц
- [x] #4 Счёт, который есть только в одном из двух снимков, считается с нулём на другой стороне; счёт, архивированный с деньгами, назван в результате
- [x] #5 У месяцев из таблицы и первого закрытого после них нет строки переоценки, и они помечены как включающие курсы; месяц, который нельзя пересчитать в валюту показа, не выдаётся за ноль
- [x] #6 Сводка года даёт сумму с начала года, среднее за месяц, прогноз на конец года и 12 столбиков; месяцы без результата в среднее не входят
- [x] #7 Подсказка о закрытии ждёт выплаты с 1-го по 10-е число, засчитывает приход до 5 дней раньше срока и не ждёт источники без дней выплат и завершённые
- [x] #8 bun run lint, bun run typecheck и bun run test проходят, покрытие packages/domain 100 %
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Шаги плана фазы 5 (docs/superpowers/plans/2026-12-05-phase-5-month-close.md), по порядку, каждый — TDD (тест падает на утверждении, потом код), отдельный коммит, перед коммитом money-invariants.

1. Задача 5 — calendar.ts: monthOf, addMonths, compareMonths, monthKey, parseMonthKey, firstDayOf, lastDayOf (на toIso/lastOfMonth). Тесты в calendar.test.ts.
2. Задача 6 — snapshot.ts: типы Snapshot/ClosedSnapshot/LegacySnapshot/SnapshotBalance/CloseWindow, LEGACY_CURRENCIES, closableMonth, closeWindow(previous, month, takenOn) — порядок аргументов из плана, snapshotTable, snapshotCapital. Тесты snapshot.test.ts и snapshot.property.test.ts (окна подряд идущих закрытий стыкуются; closableMonth никогда не текущий/будущий и не месяц со снимком).
3. Задача 7 — month-result.ts: monthResult, monthResults по таблице §3 спеки. Каждый счёт пересчитывается один раз (RateTable.convert), а все суммы и разности уже пересчитанных значений идут в Decimal повышенной точности без делений — так «Отложено + переоценка = изменение капитала» и «оттоки = поступления − Отложено» выполняются до последней цифры. Поступления — через inflowValue/RateHistory из TASK-097. Тесты month-result.test.ts + property-тесты обоих равенств.
4. Задача 8 — savings-summary.ts: savingsSummary(results, display): год последнего результата, сумма с начала года, среднее по месяцам с известным Отложено, прогноз, 12 столбиков, withRevaluation. Property: soFar = сумма известных столбиков.
5. Задача 9 — close-reminder.ts: closeReminder, CLOSE_PAYOUT_DAY = 10, PAYOUT_EARLY_DAYS = 5; выплаты 1–10 числа через payoutsBetween, жадное сопоставление по дате.
6. Экспорт из index.ts, 100 % покрытия packages/domain, lint/typecheck/test по монорепо. Решения за владельца — в docs/discovery/phase-5-execution-ledger.md (## TASK-098) в том же коммите.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Шаги 5–7 плана сделаны тремя коммитами: b79a47a (функции месяцев в calendar.ts), 4d2e07b (snapshot.ts: closableMonth, closeWindow, snapshotTable, snapshotCapital), 21ea10d (month-result.ts: monthResult, monthResults). У каждого шага RED на утверждениях после скаффолда; ключевые правила проверены мутациями (курс для Отложено, переоценка на старых остатках, ноль на отсутствующей стороне, границы окна, точность сумм). Один property-генератор не доставал до границы месяца и пропускал мутант `<` → `<=`; генерацию `today` перевёл на смещение от последнего снимка. Суммы пересчитанных значений идут через внутренний exact.ts (Decimal с точностью 1000, без делений), поэтому оба равенства выполняются до последней цифры. money-invariants — без замечаний на каждом шаге. Решения записаны в docs/discovery/phase-5-execution-ledger.md, ## TASK-098.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-22T09:51:27Z

---

Вне критериев, для владельца и TASK-100: closeReminder ждёт выплаты с 1-го по 10-е число текущего месяца (так в спеке §3 и в плане). Пока месяц закрывают в следующем за ним месяце, это те самые выплаты. Если закрывать с опозданием больше месяца (закрыть можно ноябрь, а сегодня 3 января), подсказка будет ждать январскую зарплату, хотя ноябрьские деньги пришли ещё в декабре, и напишет «Ноябрь не закрыт · ждём: …». Кнопку это не блокирует. Можно исправить одной строкой: брать 1–10 число месяца после закрываемого, а не текущего. Я сделал по спеке, решать владельцу.

Ещё для TASK-102: в SavingsSummary нет флага «сумма неполная». Если у закрытого месяца есть unconvertible.accounts, его capital и saved не учитывают эти счета, и soFar с forecast тоже окажутся неполными. Интерфейс из плана такого флага не предусматривает, так что экрану «Итогов» придётся читать unconvertible из MonthResult.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Чистая модель месяца в packages/domain, задачи 5–9 плана фазы 5, пятью коммитами:
- calendar.ts: monthOf, addMonths, compareMonths, monthKey, parseMonthKey, firstDayOf, lastDayOf.
- snapshot.ts: типы снимков, closableMonth, closeWindow(previous, month, takenOn), snapshotTable, snapshotCapital.
- month-result.ts: monthResult и monthResults по таблице §3 спеки. Отложено и переоценка считаются по каждому счёту отдельно, каждый остаток пересчитывается один раз. Поступления берутся по курсу своего дня через inflowValue из TASK-097.
- savings-summary.ts: сумма с начала года, среднее, прогноз, 12 столбиков, withRevaluation.
- close-reminder.ts: closeReminder, CLOSE_PAYOUT_DAY = 10, PAYOUT_EARLY_DAYS = 5.

Почему так. Money округляет каждое действие до 40 значащих цифр. Поэтому суммы и разности уже пересчитанных значений идут через внутренний exact.ts: Decimal с точностью 1000, который никогда не делит. Так «Отложено + переоценка = изменение капитала» и «оттоки = поступления − Отложено» выполняются до последней цифры. Интерфейсы совпадают с Shared interfaces плана. Отклонения от плана и уточнения спеки записаны в docs/discovery/phase-5-execution-ledger.md (## TASK-098):
- порядок аргументов closeWindow;
- широкий смысл notConvertible;
- soFar = null, когда в году нет ни одного известного «Отложено»;
- ранняя выплата засчитывается ещё до её дня.

Проверено:
- bun run lint, typecheck и test зелёные по всему монорепо (6/6 задач turbo, в домене 239 тестов);
- покрытие packages/domain 100 % по строкам, веткам и функциям;
- оба равенства закреплены property-тестами fast-check с независимым оракулом;
- каждый шаг прошёл RED на утверждениях после скаффолда, ключевые правила проверены мутациями;
- money-invariants на каждом шаге — без замечаний.

Риски и что дальше (комментарии в задаче):
- при закрытии с опозданием больше месяца подсказка ждёт выплаты текущего месяца, решать владельцу;
- в SavingsSummary нет флага неполной суммы, поэтому TASK-102 придётся читать unconvertible из MonthResult.
<!-- SECTION:FINAL_SUMMARY:END -->
