---
id: TASK-108
title: Проверка переводов ловит пропущенные обращения до fallback
status: In Progress
assignee: []
created_date: '2026-12-27T12:28:09Z'
updated_date: '2026-12-27T12:43:13Z'
labels:
  - phase-6
  - before-design
milestone: m-2
dependencies: []
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 106000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Сравнение двух словарей пропускает ключи, которых нет в обоих, и сломанные подстановки.

Спецификация §5. Можно до редизайна. Одна ветка task-108.

Общие файлы и возможные конфликты — apps/web/test/{locales,i18n-plural}.test.ts, apps/web/src/app/i18n.ts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 В обычном web test остаются компиляция и паритет. Проверяются непустые значения, параметры, литералы вызовов, заголовки маршрутов и явные наборы динамических ключей.
- [x] #2 Отрицательные фикстуры теряют ключ EN, ключ сразу в двух словарях и параметр. Каждый случай обнаружен независимо от fallback. Неизвестный динамический ключ в проверяемом сценарии проваливает тест.
- [x] #3 Таблица чисел из §5 покрывает RU и EN, в том числе 11–14 и составные числа. Найденные дефекты текущих словарей исправлены.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Реализация в 77fa902. Ожидает независимого ревью.

1. В apps/web: bun run test — 1150 тестов в 133 файлах. Обычный прогон проверяет компиляцию, паритет, непустые значения, параметры, литералы в TS и Vue, заголовки маршрутов и наборы динамических ключей.
2. bun run test test/locales.test.ts test/country-options.test.ts test/router.test.ts — отрицательные фикстуры проходят. Временное удаление ключа EN, того же ключа из обоих словарей, параметра и динамического ключа из обоих словарей отдельно ломало основной тест. Неизвестный title ломал router.test.ts. Без строгого режима тест списка стран видел английское название и падал на ожидании ошибки.
3. bun run test test/i18n-plural.test.ts — 26 тестов. Таблица RU/EN включает 0, 1, 2, 5, 11–14, 21, 22, 101 и 111. Для 21 и 101 записей тесты до правки выявили ошибку в обоих русских сообщениях о входе и выходе.

bun run lint, bun run lint:boundaries-check, bun run typecheck и bun run build прошли. В apps/web: bun run test:e2e --workers=1 — 2 теста на локальных портах 5187/3187. Полный обзор перевода на экранах относится к TASK-123.
<!-- SECTION:NOTES:END -->
