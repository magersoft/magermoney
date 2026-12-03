---
id: TASK-084
title: 'Настройки и валюты: сохранение профиля без связи зависает'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T19:59:23Z'
updated_date: '2026-12-03T20:01:47Z'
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

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. RED: в SettingsPage.test без связи (клиент с defaultQueryOptions, onlineManager offline, PATCH падает сетью) смена имени, языка и аватара показывает тост offline.saved и не тост об ошибке; затем связь возвращается и PATCH уходит сам; счётчик выхода (ADR 0011) видит отложенное изменение («удалить 1 запись»).
2. RED: в CurrenciesPage.test без связи перестановка валют с клавиатуры и смена главной валюты показывают offline.saved; при возврате связи PATCH уходит.
3. GREEN: useProfile().update оборачивает mutateAsync в settledOrParked(…, isPaused) и возвращает WriteOutcome, как useUpdateAccount (3db0ded). mutation-defaults.ts не трогаю (его меняет TASK-079).
4. SettingsPage.save и CurrenciesPage.applySwitch: при outcome === 'parked' тост offline.saved (существующая строка), ошибки как раньше.
5. Сверка с ux-patterns по паттерну тоста/оптимистичного сохранения, /humanize-text для текста (берём существующие строки), /impeccable аудит затронутого UI, money-invariants, lint/typecheck/test по apps/web.
<!-- SECTION:PLAN:END -->
