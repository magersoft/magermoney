---
id: TASK-071
title: 'Нижние шиты: описание для читалок и русская подпись «Закрыть»'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T15:06:30Z'
updated_date: '2026-12-03T15:17:37Z'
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
