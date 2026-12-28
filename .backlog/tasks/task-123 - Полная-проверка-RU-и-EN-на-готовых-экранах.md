---
id: TASK-123
title: Полная проверка RU и EN на готовых экранах
status: In Progress
assignee: []
created_date: '2026-12-27T12:30:07Z'
updated_date: '2026-12-28T07:02:41Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-117
  - TASK-118
  - TASK-119
  - TASK-121
  - TASK-122
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 121000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Проверка ключей не ловит текст на неверном языке или обрезанные подписи. Проверять весь интерфейс после появления новых состояний.

Спецификация §5. После принятия нового дизайна в затронутых экранах. Одна ветка task-123.

Общие файлы и возможные конфликты — apps/web/src/{locales/*.json,modules/**/ui/**,shared/dates/format.ts}, apps/web/test/{locales,interface-language}.test.ts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Составлен и пройден перечень всех маршрутов и общих листов в RU и EN, включая пустые состояния, ошибки, озвучку, заголовки, восстановление, маску и офлайн. Дефекты исправлены.
- [ ] #2 Проверены новый браузер, запомненный язык, профиль другого владельца и переключение при открытой форме. Язык документа, видимые и доступные строки согласованы.
- [ ] #3 В обоих языках проверены даты, масштабы валют, множественное число, отсутствие неизвестных ключей и обрезки на узком экране. Регрессии воспроизводятся тестами.

<!-- AC:END -->
