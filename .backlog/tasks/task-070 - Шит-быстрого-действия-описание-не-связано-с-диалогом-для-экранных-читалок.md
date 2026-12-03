---
id: TASK-070
title: 'Шит быстрого действия: описание не связано с диалогом для экранных читалок'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T14:58:17Z'
updated_date: '2026-12-03T14:59:48Z'
labels:
  - ui
  - a11y
dependencies: []
references:
  - packages/ui/src/components/quick-action/QuickActionSheet.vue
type: bug
ordinal: 68000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-066. Когда в QuickActionSheet передан description, DialogDescription не связывается с диалогом, и aria-describedby пропадает. Экранная читалка не зачитывает пояснение, которое видит зрячий пользователь.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 С переданным description у диалога есть aria-describedby, указывающий на текст описания
- [ ] #2 Без description атрибута нет и reka-ui не предупреждает в консоли
- [ ] #3 Тест проверяет оба случая
<!-- AC:END -->
