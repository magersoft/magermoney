---
id: TASK-096
title: 'Валюты: невыбранная звезда почти не видна'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T21:38:38Z'
updated_date: '2026-12-03T21:41:40Z'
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
- [ ] #1 Невыбранная звезда даёт не меньше 3:1 на всех своих фонах в обеих темах
- [ ] #2 Выбранная и невыбранная звезда по-прежнему ясно различаются не только цветом
- [ ] #3 Тест фиксирует контраст невыбранной звезды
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
<!-- SECTION:NOTES:END -->
