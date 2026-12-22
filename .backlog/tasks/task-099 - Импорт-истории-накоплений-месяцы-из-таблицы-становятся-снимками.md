---
id: TASK-099
title: 'Импорт истории накоплений: месяцы из таблицы становятся снимками'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-22T08:58:04Z'
updated_date: '2026-12-22T10:58:44Z'
labels:
  - phase-5
  - import
milestone: m-1
dependencies:
  - TASK-034
documentation:
  - docs/superpowers/specs/2026-12-05-phase-5-month-close-design.md
  - docs/superpowers/plans/2026-12-05-phase-5-month-close.md
type: feature
ordinal: 97000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
История накоплений по месяцам живёт в таблице владельца. Без неё «Итоги» начнутся с пустого места, и ни среднее, ни сравнение с прошлыми месяцами не появятся. Владелец ведёт таблицу до выхода фазы, поэтому импорт забирает все записанные к тому дню месяцы, а первый месяц в приложении — следующий за последним из них.

Репозиторий публичный: настоящая выгрузка остаётся в imports/ (в .gitignore), тесты только на синтетических CSV. План: задача 15.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Команда импорта с --history, --history-until и --history-taken-on записывает по одному снимку из таблицы на месяц: итоги в USD, EUR и RUB и комментарий; колонки «Сохранено» не читаются
- [x] #2 Строки после --history-until (живая и прогнозные) не импортируются; без --history-until или --history-taken-on импорт не запускается
- [x] #3 Последний импортированный месяц хранит день, когда его записали в таблицу; у остальных этого дня нет
- [x] #4 Пропущенный или повторный месяц и нечитаемые суммы останавливают импорт, и все проблемные строки названы сразу
- [x] #5 Уже существующие снимки этих месяцев останавливают импорт; --force заменяет только снимки из таблицы и никогда не трогает закрытые в приложении
- [x] #6 --dry-run ничего не пишет; запись идёт одной транзакцией
- [x] #7 В тестах и документах нет реальных сумм и ссылки на таблицу
- [x] #8 bun run lint, bun run typecheck и bun run test проходят
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
План (задача 15 плана фазы 5, спека §7):
1. RED: test/import/history-mapper.test.ts — parseRuMonth (12 родительных, именительный → null, «мая 2024»), mapHistory на синтетическом CSV: три итога и комментарий, колонки «Сохранено» не читаются; остановка после until; пропуск/повтор месяца называет оба месяца; нечитаемые суммы — все строки в одной ошибке; until, которого нет в таблице, — ошибка.
2. GREEN: parseRuMonth в scripts/import/numbers.ts, scripts/import/history-mapper.ts (findBlock «Месяц/Год», parseRuNumber, проверка подряд идущих месяцев, комментарий ≤ 500 символов как в БД).
3. RED: test/import/run-history.test.ts — parseArgs (--history без --history-until/--history-taken-on → ошибка; флаги без --history → ошибка; taken-on не позже месяца until → ошибка; кривые форматы), planHistory (taken_on только у последнего), writeHistory на MemorySnapshotRepository (существующие снимки останавливают без --force; --force удаляет только legacy; закрытый месяц останавливает всегда), dry-run отчёт.
4. GREEN: run.ts — вид history в IMPORT_KINDS/--only, флаги, planHistory, writeHistory через PgSnapshotRepository.insertLegacy/deleteLegacy внутри того же sql.begin, dry-run откатывается как у остальных видов; renderTotals/renderDryRun.
5. Интеграционный тест test/integration/import-history.test.ts на общей локальной базе: пользователь с префиксом task099, dry-run ничего не пишет, запись, --force при legacy и при закрытом месяце; после прогона пользователь и снимки удаляются.
6. Обновить usage в import-sheet.ts и строку в AGENTS.md § Scripts; решения — в docs/discovery/phase-5-execution-ledger.md § TASK-099.
7. money-invariants, lint/typecheck/test, коммит через /git-commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Шаги 1–2: history-mapper.ts и parseRuMonth (numbers.ts) — 14 тестов на синтетическом CSV, RED на заглушке, затем GREEN. Мутанты: чтение «Сохранено USD», чтение после строки until, приём «май», отключённая проверка повтора — каждый валит свой тест (проверку повтора пришлось ужесточить до точного текста: без неё повтор ловился веткой «пробел»).

Шаги 3–6: run.ts получил вид history (флаги --history/--history-until/--history-taken-on, --only history, planHistory, writeHistory поверх PgSnapshotRepository внутри того же sql.begin, отчёт dry-run). Юнит-тесты на MemorySnapshotRepository; мутанты (без проверки закрытого месяца, --force по всем legacy, taken-on внутри месяца, taken_on у всех месяцев) пойманы. Интеграционный тест на общей базе (пользователи task099-…, удаляются в afterAll): мутант «запись вне транзакции» валит dry-run-тест. Живой прогон CLI для t099-cli@example.com: dry-run откатился, запись прошла, повтор без --force остановлен; пользователь и снимки удалены (0 осталось). Ревью money-invariants: два should-fix и nit приняты по TDD (строгая форма суммы, метка месяца не цитируется, taken-on не позже сегодня); внескоупное — в комментарии. UI нет, поэтому ux-patterns не применим.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-22T10:57:12Z

---

Вне скоупа TASK-099 (нашёл агент money-invariants, не чинил):
1. parseRuNumber (apps/api/scripts/import/numbers.ts) выбрасывает все символы, кроме цифр, запятой, точки и минуса. Поэтому ячейка «#DIV/0!» читается как 0, «(500,00)» как +500, «1,00E+06» как 1.0006, а «−500,00» (юникодный минус) как +500. Импорт истории теперь сначала проверяет форму суммы (history-mapper.ts, SHEET_AMOUNT). Мапперы фаз 2–3 (accounts, inflows, expenses, income, rates) по-прежнему читают нестрого, и битая формула в таблице может прийти туда нулём.
2. accounts-mapper.ts:103 подставляет в сообщение об ошибке значение ячейки, а там может оказаться сумма. Правило AGENTS.md запрещает суммы в логах.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Что сделано. Импорт получил вид history (`apps/api/scripts/import/run.ts`) с флагами --history, --history-until и --history-taken-on и с поддержкой --only history. Чистый маппер `scripts/import/history-mapper.ts` находит блок по «Месяц/Год» и читает месяц (`parseRuMonth` в `numbers.ts`, родительный падеж), три итога и комментарий. Колонки «Сохранено» он не трогает и останавливается на строке --history-until, так что живая и прогнозные строки не читаются. Проблемные строки (пропуск, повтор, нечитаемая метка, пустая или нечитаемая сумма, комментарий длиннее 500 символов) он собирает в одну ошибку. В сообщениях нет ни сумм, ни содержимого ячеек. Записывает `writeHistory` через PgSnapshotRepository.insertLegacy/deleteLegacy в той же транзакции sql.begin. Существующие снимки этих месяцев останавливают импорт. С --force заменяются только legacy-месяцы из импорта, а месяц, закрытый в приложении, останавливает импорт даже с --force. Флаги проверяются до обращения к базе: --history-taken-on должен быть реальным днём после месяца until и не позже сегодня. Отчёт dry-run показывает месяцы и итоги, а у комментария только длину. Обычный запуск выводит только счётчики. Обновлены usage в import-sheet.ts и строка в AGENTS.md § Scripts. Решения записаны в docs/discovery/phase-5-execution-ledger.md § TASK-099.

Зачем. Без истории у «Итогов» нет прошлых месяцев для среднего и для сравнения (спека §7, решения 8, 12, 13).

Проверки. 18 тестов маппера и 15 тестов CLI на синтетических CSV и MemorySnapshotRepository. Каждый тест сначала увидел RED на заглушке, а мутанты к каждой защите валят свой тест. Интеграционный тест test/integration/import-history.test.ts на общей локальной базе: пользователи task099-… удаляются после прогона. Мутант «запись вне транзакции» валит его тест на dry-run. Живой прогон CLI для t099-cli@example.com прошёл: dry-run откатился, запись легла, повтор без --force остановлен. Чтение через PgSnapshotRepository.list вернуло три legacy-месяца, taken_on есть только у последнего. Пользователь и снимки удалены, осталось 0. Агент money-invariants нашёл два should-fix и один nit, все приняты: строгая форма суммы, метка месяца не цитируется, taken-on не позже сегодня. После `git merge main` (TASK-104) bun run lint (5/5), bun run typecheck (5/5) и bun run test (6/6 пакетов, api 357 тестов) зелёные, интеграция 4/4.

Риски и что дальше. Формы сумм, которые не покрыты шаблоном SHEET_AMOUNT, остановят импорт с номером строки, и тогда шаблон придётся расширить. Нестрогий parseRuNumber в мапперах фаз 2–3 и сумма в сообщении accounts-mapper вынесены комментарием в задачу и не исправлены. Импорт к прод-базе не запускался.
<!-- SECTION:FINAL_SUMMARY:END -->
