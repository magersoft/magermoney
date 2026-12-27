---
id: TASK-122
title: Мастер первого запуска и возврат из настроек
status: To Do
assignee: []
created_date: '2026-12-27T12:30:04Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-107
  - TASK-120
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 120000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Собрать существующие формы в понятный путь для пустого профиля. У владельца с данными, включая только историю, мастер не появляется.

Спецификация §2–3. После принятия нового дизайна в затронутых экранах. Одна ветка task-122.

Общие файлы и возможные конфликты — apps/web/src/{app/{AccountApp.vue,router.ts},modules/{profile,currencies,accounts,income,goals,budgets}/index.ts,modules/profile/ui/SettingsPage.vue,locales/*.json}, apps/web/e2e/{smoke,month-close}.spec.ts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Тесты AppShell проверяют порядок сессия, блокировка, маска, предложение на Home. Проверены deep link, поздний ответ, отказ сети, импорт, локальные записи, другая вкладка и смена владельца.
- [ ] #2 Все шаги §2.2, язык, сохранение, пропуск, возврат, отмена, настройка заново и повторное открытие работают на телефоне и с клавиатуры. Данные не дублируются и не очищаются.
- [ ] #3 Уход в офлайн при записи, незавершённое подтверждение и перезагрузка соблюдают §2. Очередь прежняя. Существующие smoke и Month close учитывают новое поведение пустого профиля.

<!-- AC:END -->
