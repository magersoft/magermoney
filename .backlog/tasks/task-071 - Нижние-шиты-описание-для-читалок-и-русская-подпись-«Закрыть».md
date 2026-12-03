---
id: TASK-071
title: 'Нижние шиты: описание для читалок и русская подпись «Закрыть»'
status: To Do
assignee: []
created_date: '2026-12-03T15:06:30Z'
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
