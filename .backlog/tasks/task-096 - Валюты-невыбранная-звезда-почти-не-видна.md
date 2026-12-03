---
id: TASK-096
title: 'Валюты: невыбранная звезда почти не видна'
status: Done
assignee:
  - '@claude'
created_date: '2026-12-03T21:38:38Z'
updated_date: '2026-12-03T21:43:52Z'
labels:
  - web
  - a11y
dependencies: []
priority: low
type: bug
ordinal: 94000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-095 (комментарий в TASK-095). Невыбранная звезда главной валюты в CurrenciesPage.vue (класс text-muted-foreground/60) даёт 2,27:1 на светлом полотне. Звезда — единственное, что показывает, что строку можно сделать главной, поэтому ей нужно 3:1 (WCAG 1.4.11).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Невыбранная звезда даёт не меньше 3:1 на всех своих фонах в обеих темах
- [x] #2 Выбранная и невыбранная звезда по-прежнему ясно различаются не только цветом
- [x] #3 Тест фиксирует контраст невыбранной звезды
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Падающий тест в apps/web/test/CurrenciesPage.test.ts: невыбранная звезда (EUR при главной USD) меряется через @magermoney/ui/test/paint на formPlacements (обе темы × полотно, карточка, шит) и должна дать >= 3:1. Сейчас text-muted-foreground/60 даёт ~2.27 — тест должен упасть на этом числе.
2. Тест-страж для AC #2: у выбранной звезды fill-current (залитая), у невыбранной нет (контур), радио checked только у главной; подпись «main currency» уже проверяет соседний тест.
3. Правка: невыбранной звезде text-muted-foreground без /60 — существующая роль для значков без подложки, так же нарисована незакреплённая звезда в AccountDetailPage.vue. Новых цветов нет.
4. Сверка с ux-patterns (radio/selection pattern, check_accessibility), аудит /impeccable затронутого места.
5. lint, typecheck, test по apps/web; коммит через /git-commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
RED: новый тест (formPlacements, модель пикселя @magermoney/ui/test/paint) упал на 5 из 6 мест: светлое полотно 2.267, светлые карточка/шит 2.326, тёмная карточка 2.925, тёмный шит 2.678 (тёмное полотно уже было выше 3). GREEN: text-muted-foreground без /60 — та же роль, что у незакреплённой звезды в AccountDetailPage.vue. Теперь 4.545 (светлое полотно) … 6.297 (тёмное полотно); выбранная звезда для сравнения 4.517 … 6.118. Тест-страж AC #2 (заливка у выбранной, контур fill="none" у невыбранной, radio checked только у главной) проходил и до правки; проверен мутантом: fill-current на невыбранной звезде роняет его на нужном утверждении, мутант откатан.

ux-patterns: get_pattern radio (Accessibility) требует ясного визуального различия выбранного и невыбранного, видимого фокуса и цели 44×44. Принял: различие держится на форме (залитая звезда против контура fill="none"), на radio checked и на подписи «main currency» у главной строки; цель size-11 = 44px; фокус — peer-focus-visible:outline-2 outline-ring. check_accessibility по разметке двух звёзд нарушений не нашёл (это статическая эвристика, критерии помечены как непроверенные). Не принял совет про fieldset/legend: каждое радио названо своим aria-label, а группировка — за пределами задачи.
/impeccable audit (точечно, на звезде): impeccable detect по CurrenciesPage.vue вернул [] — с положительным контролем (файл с Inter и фиолетовым градиентом детектор ловит). Цвет — только роль muted-foreground из tokens.css, новых цветов нет; тёмная тема проверена тем же тестом. Живой рендер не поднимал: класс text-muted-foreground уже рисует ручку перетаскивания в той же строке, а модель пикселя откалибрована по Chromium с погрешностью до 0.07 вниз при запасе 4.545 против 3.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Невыбранная звезда главной валюты в CurrenciesPage.vue теперь text-muted-foreground в полную силу, а не /60 — та же роль, что у незакреплённой звезды в AccountDetailPage.vue. Новых цветов нет.

Замер по модели пикселя @magermoney/ui/test/paint, без округления: было 2.267 (светлое полотно), 2.326 (светлые карточка и шит), 2.925 (тёмная карточка), 2.678 (тёмный шит). Стало 4.545 / 4.832 / 4.832 в светлой теме и 6.297 / 5.533 / 4.725 в тёмной (полотно / карточка / шит).

Тесты в apps/web/test/CurrenciesPage.test.ts: (1) it.each(formPlacements) — невыбранная звезда даёт >= 3:1; до правки упал на 5 из 6 мест по правильной причине. (2) Страж различия не только цветом (WCAG 1.4.1): у выбранной звезды fill-current и checked, у невыбранной нет fill-* классов, fill="none" и radio не checked; проверен мутантом (fill-current на невыбранной роняет его). Подпись «main currency» у главной строки проверял уже существующий тест.

Проверки: bun run lint (exit 0), bun run typecheck (exit 0), bun run test в apps/web — 124 файла, 987 тестов зелёные; prettier --check чистый; [Vue warn] в тестах страницы — 0. impeccable detect по странице — [] при сработавшем положительном контроле. Живой рендер не поднимал.

Коммит b078614 на ветке task-096.
<!-- SECTION:FINAL_SUMMARY:END -->
