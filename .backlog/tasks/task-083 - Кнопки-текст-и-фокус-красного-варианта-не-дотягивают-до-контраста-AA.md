---
id: TASK-083
title: 'Кнопки: текст и фокус красного варианта не дотягивают до контраста AA'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T19:49:14Z'
updated_date: '2026-12-03T20:07:27Z'
labels:
  - ui
  - a11y
dependencies: []
references:
  - docs/design/direction.md
  - packages/ui/src/components/ui/button/index.ts
priority: medium
type: bug
ordinal: 81000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-080 при аудите /impeccable. Текст destructive-варианта кнопки (buttonVariants в packages/ui/src/components/ui/button/index.ts: text-destructive на bg-destructive/10 поверх подвала bg-muted/50) даёт 3,99:1 в светлой теме и 3,28:1 в тёмной; при 14 px/500 нужно 4,5:1 (WCAG 1.4.3 AA). Это «Удалить» в GoalPage и AssetPage и «Выйти» в SettingsPage. Кольцо фокуса этого варианта (focus-visible:ring-destructive/20, в тёмной /40) поверх розовой заливки почти не видно. Основной вариант (bg-primary, белый текст) — 4,499:1, ровно на пороге в обеих темах. Замер агента: композиция вычисленных цветов на canvas и пиксель снимка Chromium.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Текст красного варианта кнопки даёт не меньше 4,5:1 на всех фонах, где он стоит, в светлой и тёмной темах
- [ ] #2 Кольцо фокуса красного варианта заметно: не меньше 3:1 к соседним цветам (WCAG 1.4.11)
- [ ] #3 Основной вариант кнопки проходит 4,5:1 с запасом, а не на пороге
- [ ] #4 Тест или скрипт фиксирует контраст этих пар цветов
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Решение владельца (2026-12-03, в этой вкладке): вариант A для красной кнопки и accent-fill 0.565 для основной. Снимки трёх вариантов и замеры — в заметках.
1. TDD: новый packages/ui/test/button-contrast.test.ts. Он читает tokens.css, index.css, AlertDialogFooter.vue и классы cn(buttonVariants(...)), то есть ровно то, что рисует кнопка. Слои композируются в гамма-sRGB с 8-битным квантованием, как в пикселе Chromium, и сравниваются без округления. Проверки: текст destructive не ниже 4,5 в покое и при наведении на полотне, карточке, шите и подвале диалога в обеих темах; кольцо и рамка фокуса не ниже 3 к заливке и к поверхности; белый на accent-fill не ниже 4,6 (запас); тот же красный как текст ошибки — не ниже 4,5 на всех поверхностях; призрачная кнопка с text-destructive — не ниже 4,5 при наведении. Сначала убедиться, что тест красный из-за текущих значений (3,97 / 3,21 и т. д.), а не из-за парсинга.
2. Токены: --mm-light-destructive oklch(0.515 0.19 25), --mm-dark-destructive oklch(0.80 0.114 25) и проводка в обе тёмные ветки; в index.css --destructive: var(--mm-destructive). accent-fill 0.574 → 0.565 в обеих темах. --mm-negative не трогать.
3. buttonVariants destructive: bg-destructive/10 и hover:bg-destructive/14 в обеих темах (без dark-оверрайдов), сплошное focus-visible:ring-2 ring-destructive и border-destructive.
4. Проверить остальных потребителей --destructive (тексты ошибок, aria-invalid у полей, Badge и DropdownMenuItem destructive): старый и новый контраст, ничего не стало хуже.
5. Обновить docs/design/direction.md: таблицы токенов, роль destructive, новое значение accent-fill.
6. Живая проверка на стенде :5182 пикселем Chromium, ux-patterns, /impeccable audit, lint, typecheck и test, /git-commit, финализация.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Повтор замера TASK-080 двумя своими способами.
1) Аналитически, без браузера (скрипт в scratchpad): токены из tokens.css, oklch → sRGB, слои композируются в гамма-sRGB, как это делает Chromium (popover → подвал bg-muted/50 = ink 2,5 % → заливка кнопки destructive/10, в тёмной /20 → текст --mm-negative).
2) Пиксель Chromium (Playwright, временный стенд apps/web/task083-harness на :5182 с CSS приложения, переходы заморожены, DPR 1, PNG декодирован canvas): цвет текста снят с непрозрачного образца того же токена, фон — пиксель кнопки.
Цифры (аналитика / пиксель):
- «Выйти» в подвале AlertDialog: светлая 3,97 / 3,99; тёмная 3,21 / 3,28 — совпадает с TASK-080.
- «Удалить цель» на полотне (GoalPage, AssetPage): светлая 3,92 / 3,91; тёмная 4,46 / 4,51.
- Наведение (hover:bg-destructive/20, в тёмной /30): светлая 3,38 / 3,37; тёмная 3,68 / 3,65; в подвале тёмной 2,76 (аналитика).
- Кольцо фокуса: к заливке 1,16 / 1,17 (светлая), 1,36–1,48 (тёмная); к поверхности снаружи 1,34 (светлая), 1,80–2,00 (тёмная). Нужно 3:1.
- Основной вариант, белый на accent-fill: 4,513 без квантования, 4,499 в пикселе (#3972e1) — 8-битное округление роняет его под порог.
Ещё: призрачные кнопки с text-destructive в шитах (ExpenseSheet и др.) при наведении 4,35 (светлая) и 4,25 (тёмная). В тёмной подвал диалога светлее surface-raised, и голый --mm-negative на нём даёт 4,24, поэтому в тёмной одним тоном без снижения заливки не обойтись: при заливке 20 % даже L 0,84 даёт при наведении 3,59.
<!-- SECTION:NOTES:END -->
