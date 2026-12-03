---
id: TASK-084
title: 'Настройки и валюты: сохранение профиля без связи зависает'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T19:59:23Z'
updated_date: '2026-12-03T20:00:09Z'
labels:
  - web
  - offline
dependencies: []
references:
  - docs/adr/0012-writes-are-online-only-unless-registered.md
priority: medium
type: bug
ordinal: 82000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-076. После ADR 0012 запись профиля стоит в офлайн-очереди (PARKED_OFFLINE): без связи она откладывается до связи и не теряется. Но SettingsPage (имя, язык, валюта) и переключатель порядка валют в CurrenciesPage ждут await update(), а промис не завершится, пока связь не вернётся. На экране настроек кнопка остаётся в состоянии сохранения, и человек не узнаёт, что изменение отложено. Так же было у правки счёта, и TASK-076 починила её через settledOrParked и тост offline.saved.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Без связи изменение профиля на экране настроек и порядок валют сразу показывают, что изменение сохранено на устройстве до связи, а кнопка перестаёт крутиться
- [ ] #2 Когда связь вернётся, отложенное изменение профиля уходит на сервер само
- [ ] #3 Тесты воспроизводят сохранение без связи на обоих экранах
<!-- AC:END -->
