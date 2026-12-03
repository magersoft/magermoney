---
id: TASK-071
title: 'Нижние шиты: описание для читалок и русская подпись «Закрыть»'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T15:06:30Z'
updated_date: '2026-12-03T15:21:11Z'
labels:
  - ui
  - a11y
dependencies: []
references:
  - packages/ui/src/components/sheet/SheetContent.vue
type: bug
ordinal: 69000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-070. Тот же класс дыр, что TASK-070 закрыла в QuickActionSheet, остался у других шитов: ManualRateSheet.vue и PeriodSheet.vue рендерят SheetContent без описания и без явного отказа от aria-describedby, поэтому остаётся висящий id и reka-ui пишет предупреждение в консоль (оно видно и в stderr swipe-dismiss.test.ts); SheetFallback.vue при загрузке передаёт пустой aria-describedby; у SheetContent.vue скрытая подпись кнопки закрытия «Close» по-английски в русском интерфейсе.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 У ManualRateSheet, PeriodSheet и SheetFallback нет висящего или пустого aria-describedby, reka-ui не предупреждает
- [ ] #2 Подпись кнопки закрытия шита переводится вместе с интерфейсом
- [ ] #3 Тесты проверяют атрибуты и подпись
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. packages/ui SheetContent: проп closeLabel со значением по умолчанию 'Close' (packages/ui не знает про vue-i18n), sr-only подпись кнопки закрытия берётся из него. Сначала падающий тест в packages/ui/test (новый sheet-content.test.ts): подпись по умолчанию, подпись из пропа; плюс регресс-проверки, что явный отказ aria-describedby=undefined проходит через SheetContent (нет атрибута, reka молчит), а SheetDescription связывается.
2. swipe-dismiss.test.ts: фикстура голого SheetContent без описания — явный отказ aria-describedby=undefined, как в шитах приложения; спай console.warn, чтобы предупреждение reka не вернулось в stderr.
3. apps/web: ManualRateSheet и PeriodSheet — :aria-describedby="undefined" (описания у них нет; приём уже принят в MarkField/AvatarSheet/AccountsFilterSheet), SheetFallback в загрузке — undefined вместо пустой строки; в состоянии ошибки reka связывает SheetDescription сама. Сначала падающий тест в apps/web/test (новый sheet-a11y.test.ts): атрибут, отсутствие предупреждения, имя кнопки закрытия «Закрыть».
4. Все SheetContent в apps/web с крестиком (ещё MarkField, LinkAccountSheet, AvatarSheet, AccountsFilterSheet, ValuationSheet) получают :close-label="t('sheet.close')" — ключ уже есть в обеих локалях, новой копии нет. Тест-страж по исходникам: каждый SheetContent в apps/web/src либо передаёт close-label, либо прячет крестик.
5. ux-patterns по паттерну модального нижнего шита, /impeccable аудит затронутого, lint/typecheck/test по ui и web, коммиты через /git-commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
TDD-цикл пройден по каждому срезу, RED по правильной причине:
- packages/ui/test/sheet-content.test.ts: подпись по умолчанию Close, подпись из closeLabel (RED: Close вместо Закрыть), явный отказ aria-describedby=undefined снимает атрибут без предупреждения, SheetDescription связывается; позитивный контроль — без описания и без отказа reka предупреждает, значит спай слышит.
- swipe-dismiss.test.ts: спай console.warn в блоке шитов (RED: warn вызван 1 раз в двух тестах), фикстура SheetContent получила явный отказ; stderr чистый.
- apps/web/test/sheet-a11y.test.ts: ManualRateSheet, PeriodSheet, SheetFallback(loading) — нет aria-describedby, reka молчит, крестик «Закрыть» (RED: 5 из 6); SheetFallback(failed) указывает на alert с текстом ошибки (регресс-страж, был зелёным).
- apps/web/test/sheet-close-label.test.ts: страж по исходникам — каждый SheetContent в apps/web/src либо передаёт :close-label="t('sheet.close')", либо прячет крестик (RED ровно на MarkField, AccountsFilterSheet, ValuationSheet, LinkAccountSheet, AvatarSheet). Парсер тега проверен на AccountsFilterSheet, где атрибут стоит после обработчика со стрелкой.
- Новой копии нет: ключ sheet.close уже есть в ru/en.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-03T15:21:11Z

---

Вне скоупа (не чинил): крестик в packages/ui SheetContent.vue — DialogClose с Button size="icon-sm", это 28px. Выше минимума WCAG 2.5.8 (24px), но ниже 44px, которые держат крестики QuickActionSheet и SheetFallback. Касается всех шитов, где крестик рисует SheetContent: ManualRateSheet, PeriodSheet, MarkField, AccountsFilterSheet, ValuationSheet, LinkAccountSheet, AvatarSheet. Нашёл при аудите /impeccable.

---
<!-- COMMENTS:END -->
