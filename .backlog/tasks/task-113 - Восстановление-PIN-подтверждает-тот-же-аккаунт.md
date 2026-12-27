---
id: TASK-113
title: Восстановление PIN подтверждает тот же аккаунт
status: To Do
assignee: []
created_date: '2026-12-27T12:28:23Z'
labels:
  - phase-6
  - before-design
milestone: m-2
dependencies:
  - TASK-111
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 111000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

При потере обоих методов человек должен сохранить ещё не отправленные записи. Обычная сессия или чужой callback недостаточны.

Спецификация §4.2–4.4. Можно до редизайна. Одна ветка task-113.

Общие файлы и возможные конфликты — apps/web/src/modules/auth/{index.ts,application/**,infrastructure/**}, apps/web/src/modules/device-lock/index.ts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Отдельный одноразовый поток по ссылке подтверждает прежнего владельца онлайн. Свежая проверка passkey также позволяет заменить PIN без почты.
- [ ] #2 Тесты покрывают другой аккаунт, перехват обычного callback, повтор, истечение, отсутствие сети, отмену и отказ записи. Ничто не переключает основную сессию и не очищает очередь.
- [ ] #3 Только успешная замена после почтовой проверки снимает старую привязку passkey и отзывает допуски. Код и данные входа исключены из логов и долгосрочного хранения.

<!-- AC:END -->
