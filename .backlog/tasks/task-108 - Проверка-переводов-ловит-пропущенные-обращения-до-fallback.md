---
id: TASK-108
title: Проверка переводов ловит пропущенные обращения до fallback
status: To Do
assignee: []
created_date: '2026-12-27T12:28:09Z'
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

- [ ] #1 В обычном web test остаются компиляция и паритет. Проверяются непустые значения, параметры, литералы вызовов, заголовки маршрутов и явные наборы динамических ключей.
- [ ] #2 Отрицательные фикстуры теряют ключ EN, ключ сразу в двух словарях и параметр. Каждый случай обнаружен независимо от fallback. Неизвестный динамический ключ в проверяемом сценарии проваливает тест.
- [ ] #3 Таблица чисел из §5 покрывает RU и EN, в том числе 11–14 и составные числа. Найденные дефекты текущих словарей исправлены.

<!-- AC:END -->
