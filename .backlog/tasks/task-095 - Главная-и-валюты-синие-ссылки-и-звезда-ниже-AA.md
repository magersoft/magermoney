---
id: TASK-095
title: 'Главная и валюты: синие ссылки и звезда ниже AA'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T21:24:10Z'
updated_date: '2026-12-03T21:29:36Z'
labels:
  - web
  - a11y
dependencies: []
references:
  - docs/design/direction.md
priority: medium
type: bug
ordinal: 93000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-092 (комментарий в TASK-092). Текстовые ссылки на главной с классом text-primary (dashboard/ui/UpcomingBlock.vue:72, AccountsStripBlock.vue:58, TotalBalanceBlock.vue:115, MonthPlanDonut.vue:63) дают 4,40:1 на светлом полотне и 2,71–3,61 в тёмной теме; нужно 4,5:1 (WCAG 1.4.3). Звезда главной валюты в CurrenciesPage.vue:304 (text-primary, значок) в тёмной теме даёт 3,17 на карточке и 2,71 на шите; нужно 3:1 (WCAG 1.4.11). Это тот же дефект, что TASK-092 исправила у кнопки-ссылки: text-primary — цвет заливки, а не текста.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Текстовые ссылки главной дают не меньше 4,5:1 на всех своих фонах в обеих темах
- [ ] #2 Звезда главной валюты даёт не меньше 3:1 на карточке и на шите в обеих темах
- [ ] #3 В apps/web не остаётся текста или значков на голой поверхности с цветом text-primary
- [ ] #4 Тест фиксирует цвет ссылок и звезды
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Тесты сначала (TDD), замер через packages/ui/test/support/paint.ts (8-битный пиксель):
   - DashboardPage.test.ts: монтирую главную в пустом состоянии (один счёт, без доходов и расходов), где видны все четыре ссылки; цвет текста каждой ссылки беру из её отрисованных классов и меряю >= 4.5 на полотне, карточке и шите в обеих темах.
   - CurrenciesPage.test.ts: та же схема для звезды главной валюты, порог 3:1 (WCAG 1.4.11).
   - Новый node-тест в apps/web: в исходниках src нет text-/fill-/stroke-primary ни с каким префиксом состояния или прозрачностью (AC #3), с позитивным и негативным контролем регулярки.
   - Чтобы apps/web брал прибор через имя пакета, а не относительным путём через границу пакетов, packages/ui экспортирует test/support/paint.ts подпутём.
2. Убеждаюсь, что тесты красные по нужной причине (4.40 / 2.71-3.61 у ссылок, 3.17 / 2.71 у звезды).
3. Меняю text-primary на text-accent-foreground в UpcomingBlock, AccountsStripBlock, TotalBalanceBlock, MonthPlanDonut и у звезды в CurrenciesPage. Заливки (bg-primary, accent-primary у чекбоксов) не трогаю.
4. direction.md: правило про ссылку расширяю на текстовые ссылки и значки приложения.
5. ux-patterns по ссылкам и звезде-переключателю; /impeccable по затронутым экранам; живая проверка пикселя в Playwright на своём vite :5182 с подменённым API.
6. lint, typecheck, test целиком (трогаю packages/ui); коммит через /git-commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Красный этап (до правки), замер через @magermoney/ui/test/paint (8-битный пиксель):
- Ссылки главной (все четыре, expect.soft): 4.403 на светлом полотне; в тёмной теме 3.607 на полотне, 3.169 на карточке, 2.707 на шите. Светлые карточка и шит уже проходили.
- Звезда главной валюты: красная только на тёмном шите, 2.707 < 3. На тёмной карточке 3.169, на тёмном полотне 3.607, это проходит 3:1; в описании задачи карточка названа ошибочно. Сама строка списка стоит на полотне (bg-background).
- Сторож brand-fill-as-ink.test.ts нашёл ровно пять мест: CurrenciesPage, AccountsStripBlock, MonthPlanDonut, TotalBalanceBlock, UpcomingBlock. Контроль регулярки: hover:text-primary/80, [&_svg]:fill-primary, stroke-primary! ловятся; bg-primary, text-primary-foreground, accent-primary, ring-primary нет.
- packages/ui экспортирует test/support/paint.ts как @magermoney/ui/test/paint, чтобы apps/web не тянул прибор относительным путём через границу пакетов.
<!-- SECTION:NOTES:END -->
