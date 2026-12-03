---
id: TASK-085
title: 'Офлайн: служебные записи очереди пропадают из открытой вкладки через неделю'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T20:07:06Z'
updated_date: '2026-12-03T20:08:04Z'
labels:
  - web
  - offline
dependencies: []
references:
  - docs/adr/0013-parked-writes-are-saved-at-once-and-outlive-the-cache-age.md
priority: low
type: bug
ordinal: 83000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-078. Запросы под ключом ["offline"] (карта pending-id, отметка владельца кэша из ADR 0011) хранят то, что нельзя получить с сервера заново, но без подписчиков TanStack удаляет их по gcTime, а он у запросов неделя. Если вкладка открыта дольше недели, сборщик уносит их из кэша, и следующее сохранение уносит их из IndexedDB. Без карты pending-id правка, стоящая в очереди за созданием, не найдёт свою строку; без отметки владельца следующий вход посчитает кэш ничьим и сбросит ответы (ADR 0011).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Запросы под ["offline"] не удаляются сборщиком TanStack, сколько бы ни была открыта вкладка
- [ ] #2 Выход из аккаунта и вход другого по-прежнему очищают их по правилам ADR 0011
- [ ] #3 Тест воспроизводит открытую вкладку дольше gcTime
<!-- AC:END -->
