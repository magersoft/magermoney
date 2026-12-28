---
id: TASK-127
title: E2E офлайна, смены владельца и обновления
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T12:30:26Z'
updated_date: '2026-12-28T04:03:00Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-114
  - TASK-115
  - TASK-120
  - TASK-122
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 125000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Проверить политику очереди через настоящий service worker и две версии приложения после устранения риска TASK-106.

Спецификация §6.4. После принятия нового дизайна в затронутых экранах. Одна ветка task-127.

Общие файлы и возможные конфликты — apps/web/e2e/{offline,upgrade}.spec.ts, apps/web/e2e/fixtures/**, apps/web/playwright.config.ts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 В собранной PWA в Chromium проверены офлайн-перезапуск, отказ online-only и сохранение зарегистрированной записи. Две вкладки дают ровно один результат после восстановления сети.
- [x] #2 Воспроизведены отказ и исправление Unsaved write, истечение, возврат, отмена выхода и запоздалый ответ при замене владельца. В офлайне B не видит A.
- [x] #3 Обновление в момент отправки не теряет запись или черновик. Отдельно проверен отказ после закрытия исходной вкладки без отката на снимок прошлой версии.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Ревизия: каждая часть критерия → тест → порча кода. 2. Дописать только то, чего нет. 3. Время полного e2e, ускорение без потери сценариев. 4. Прогоны ×5, полный e2e, отчёт.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Ветка task-125. Новое: stale-tab.spec.ts:224 (два живых окна, ровно две отправки, порядок), pwa-update.spec.ts:216 (отказ после закрытия окна и смены версии), device-lock.spec.ts:295 (отменённый выход хранит очередь). Порча: без очереди окон, с захватом чужих записей, с переносом снимка прошлой версии (снимаются обе защиты) тесты падают.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-28T04:03:00Z

---

Соседнее окно показывает прежний остаток, пока человек не вернётся в него и ответу не исполнится минута. Данные верны, ADR 0018 живого обновления не обещает. Отдельная задача не нужна.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Добавлены два живых окна, отказ записи после смены версии и отменённый выход с очередью. Проверено на слиянии с main 1ac40259: lint, границы и типы чисто, Vitest 6013 из 6013, обновление PWA 3 из 3, полный e2e 517 из 517. Независимое ревью: сливать.
<!-- SECTION:FINAL_SUMMARY:END -->
