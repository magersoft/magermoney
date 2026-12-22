---
id: TASK-100
title: 'Закрытие месяца: экран в два шага и подсказка на Главной'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-22T08:58:07Z'
updated_date: '2026-12-22T11:26:56Z'
labels:
  - phase-5
  - web
  - ux
milestone: m-1
dependencies:
  - TASK-034
references:
  - docs/adr/0019-month-close-is-manual-and-has-no-spends.md
documentation:
  - docs/superpowers/specs/2026-12-05-phase-5-month-close-design.md
  - docs/superpowers/plans/2026-12-05-phase-5-month-close.md
type: feature
ordinal: 98000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Владелец закрывает месяц после 10-го числа, когда пришли все выплаты: обновляет остатки по счетам и записывает, сколько отложено. Сейчас это делается в таблице. Экран должен повторить этот порядок и до подтверждения показать, что получится, а Главная — напомнить, что месяц ещё не закрыт и каких выплат он ждёт.

Крона нет: снимок делает сервер в момент подтверждения (ADR 0019). План: задачи 16–18.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Шаг «Остатки» показывает активные счета, давно не обновлявшиеся сверху; остаток обновляется прямо оттуда, в том числе без связи
- [ ] #2 Шаг «Итог» до закрытия показывает капитал тогда и сейчас, отложено, курсы и крипту, поступления и оттоки рядом с планом; у первого месяца после таблицы вместо строки курсов сказано, почему её нет
- [ ] #3 Закрытие с комментарием создаёт снимок и открывает экран месяца; повтор после обрыва связи не создаёт второй снимок
- [ ] #4 Без связи закрыть нельзя, и экран говорит почему; закрытие не попадает в очередь отложенных записей
- [ ] #5 Если месяц уже закрыт на другом устройстве, экран сообщает об этом, обновляет данные и ведёт в «Итоги»
- [ ] #6 Последний закрытый месяц можно переснять с обязательным комментарием; поле открывается с прежним комментарием
- [ ] #7 На Главной над плитками видно «Ноябрь не закрыт · ждём: …» или «Можно закрыть ноябрь» со ссылкой на закрытие; когда закрывать нечего, блока нет
- [ ] #8 Экраны проверены в браузере на 360 и 1280 px в светлой и тёмной теме
- [ ] #9 bun run lint, bun run typecheck и bun run test проходят, сборка веба проходит
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
План (задачи 16–18 плана фазы 5, в их порядке; домен и API уже в main — только их функции).

1. Задача 16 — data-модуль apps/web/src/modules/snapshots (TDD, test/use-month-results.test.ts + fixtures/snapshots.ts):
   - domain/mappers.ts toSnapshot(dto, registry); infrastructure/snapshots-api.ts (list, close с Idempotency-Key, retake);
   - application: useSnapshots (SNAPSHOTS_KEY), useCloseMonth (intentKey: один ключ на намерение, сохраняется после сетевого сбоя, новый после ответа; инвалидирует SNAPSHOTS_KEY при успехе и 409), useRetake, useMonthResults (monthResults + savingsSummary + closable; история курсов с from первого окна, null при одних legacy), useClosePreview(month) — monthResult(предыдущий снимок до месяца, previewSnapshot(...)) с plannedOutgoUsd из monthPlannedOutgoUsd; плюс «капитал тогда» и непосчитанное с именами;
   - index.ts + offline.ts только с ключом; ни одна мутация не регистрируется в офлайн-очереди (ADR 0012): без связи close() сразу отклоняется.
2. Задача 17 — /close (name close-month) в savings: CloseMonthPage + CloseBalancesStep + CloseResultStep + общий MonthBreakdown; шаг в URL (?step=result), режим пересъёмки ?retake=<id>.
   - до разметки: /frontend-design, ux-patterns (multi-step form, confirmation), /animate для перехода шагов (пресеты packages/ui с reduced motion);
   - тесты внутри AppShell: заголовок «Закрыть ноябрь», шаг 1 — активные счета, давно не обновлённые сверху, RecordBalanceSheet и новый остаток; «Дальше»; шаг 2 — капитал тогда/сейчас, отложено, курсы и крипта (или причина на переходном месяце), поступления, оттоки рядом с планом; «Закрыть» шлёт {month, comment} и ведёт на /results/2026-11; офлайн — действие выключено и строка про сеть, шаг 1 работает; 409 — сообщение, перезапрос снимков, путь в Итоги; пересъёмка — поле с прежним комментарием, пустой выключает «Переснять», успех — на экран месяца; нечего закрывать — ссылка в Итоги;
   - роуты /close и минимальный /results/:month (экран месяца строит TASK-102; минимум, которого требует план, — решение в журнале фазы), nav.ts: Цели владеют /close и /results;
   - ключи month_not_closable, month_already_closed, no_accounts, snapshot_not_retakeable в error-messages и обе локали; тексты через /humanize-text.
3. Задача 18 — подсказка на Главной: CloseReminderBlock над плитками из closeReminder + closable; «Ноябрь не закрыт · ждём: …» / «Можно закрыть ноябрь» со ссылкой на /close; нет закрываемого месяца — нет блока (тесты CloseReminderBlock.test.ts, DashboardPage.test.ts).
4. Проверки: money-invariants перед коммитами, lint/typecheck/test/build веба; живая проверка на общей базе своим пользователем t100-…@example.com (API 3014, web 5184, свой Playwright): закрыть месяц, переснять, подсказка, офлайн шага «Итог»; 360/1280, светлая/тёмная; /impeccable; затем удалить пользователя и данные, остановить серверы.
5. Решения за владельца — в docs/discovery/phase-5-execution-ledger.md (## TASK-100) в коммите с кодом. Коммиты по задачам плана через /git-commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Задача 16 (data-модуль snapshots) — коммит 7b85e68. money-invariants прогнан дважды: первая проверка нашла отказ /rates/history после 400 дней, подсчёт неприехавших списков как пустых и обрезку поступлений на 200 строках; всё исправлено с тестами (splitPeriod в calendar.ts, isLoaded у списков, курсор в inflowsApi.list). Повторная проверка нашла refetch выключенного запроса и оптимистичную запись в неотвеченный список — тоже исправлено. Решения записаны в журнал фазы, раздел TASK-100. Веб 1057/1057, vue-tsc и eslint чистые, domain/contracts/api зелёные.

Задача 17, ux-patterns. get_pattern wizard: индикатор шагов, фокус по логичному порядку, объявлять смену шага, пустое/загрузка/ошибка в том же контейнере, проверка с клавиатуры и с reduced motion. Принято: шаги в ol с aria-current=step, шаг в URL (?step=result) — «назад» ходит по шагам; при смене шага фокус на h2 шага (tabindex=-1), проверено в браузере; ошибка превью и скелетон внутри шага. Паттерна confirmation-dialog в каталоге нет: подтверждением служит сам шаг «Итог» (всё видно до нажатия), диалога сверху нет. check_accessibility и review_code вернули пусто (статический детектор, пустой ответ ничего не доказывает) — проверял отрисованное: computed outline у строк счетов, поля комментария (рисует обёртка) и ссылки «К итогам» solid 2–3px; переход шага покадрово: без reduced motion сдвиг 8px, с reduce 0px и только opacity.
<!-- SECTION:NOTES:END -->
