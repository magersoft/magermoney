---
id: TASK-078
title: >-
  Офлайн: персистер теряет последнюю секунду изменений и выбрасывает записи
  старше недели
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T18:48:09Z'
updated_date: '2026-12-03T19:41:03Z'
labels:
  - web
  - offline
dependencies: []
references:
  - docs/adr/0007-idempotency-keys.md
  - docs/adr/0009-parked-writes-cross-a-release.md
priority: low
type: bug
ordinal: 76000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-067 и TASK-072. Персистер (createAsyncStoragePersister в apps/web/src/app/query.ts) сохраняет кэш не чаще раза в секунду: если закрыть или перезагрузить вкладку в эту секунду, последнее изменение теряется, включая запись, отложенную за миг до закрытия, и «Убрать» в списке несохранённых. Кроме того, PERSIST_MAX_AGE (неделя) выбрасывает весь кэш вместе с отложенными записями, если приложение неделю не открывали, хотя ключи идемпотентности живут 30 дней (ADR 0007) и запись можно было бы безопасно отправить позже.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Запись, отложенная без связи, и изменение списка несохранённых сохраняются в IndexedDB так, что закрытие вкладки сразу после них ничего не теряет
- [ ] #2 Отложенные записи и список несохранённых не выбрасываются по возрасту кэша, пока жив ключ идемпотентности, или выбрасываются с видимым уведомлением
- [ ] #3 Тесты воспроизводят оба случая
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Факты о TanStack Query persist-client 5.102.8 (Context7 /tanstack/query + исходники в node_modules):
1. createAsyncStoragePersister: throttleTime по умолчанию 1000 мс. asyncThrottle срабатывает в начале и в конце окна: первое сохранение после тихой секунды пишется сразу, всё, что пришло в следующую секунду, откладывается до её конца и пишется одним последним снимком. Закрыть вкладку внутри этой секунды значит потерять изменение. Сбросить отложенное (flush) или отменить его API персистера не умеет.
2. persistQueryClientSubscribe сохраняет на каждое событие added/removed/updated обоих кэшей (запросов и мутаций). Снимок (dehydrate) снимается сразу в момент события, отложена только запись. Мутация попадает в снимок только на паузе (defaultShouldDehydrateMutation = state.isPaused), то есть на событии pause.
3. persistQueryClientSave в документации назван способом сохранить «в выбранный момент», но идёт через тот же persister.persistClient, а значит через тот же троттлинг. throttleTime: 0 снимает его для всего кэша: каждый fetch пишет весь кэш.
4. maxAge: persistQueryClientRestore сравнивает Date.now() - timestamp > maxAge. timestamp — время последнего сохранения кэша, а не возраст каждой записи. Если кэш просрочен, сброшен по buster или без timestamp, вызывается persister.removeClient() и IndexedDB очищается целиком, вместе с записями, молча (в документации так и написано: silently discarded). Хука, который фильтровал бы записи по возрасту при восстановлении, нет: hydrateOptions по возрасту не фильтрует. Есть два места: restoreClient у обёртки персистера (так уже сделан acrossReleases) и dehydrateOptions.shouldDehydrate* при сохранении.
5. Восстановленная мутация сохраняет свой submittedAt: execute() для status pending отправляет только continue, без нового pending. Значит, submittedAt — это момент, когда человек сделал запись, и он переживает перезапуски. Исключение: retryUnsaved строит новую мутацию, и submittedAt становится временем повтора (madeAt хранится только в памяти, в WeakMap).
6. timestamp обновляется при каждом сохранении, поэтому неделя считается от последнего открытия приложения, а не от создания записи. Запись может быть старше 30 дней уже сегодня, если приложение иногда открывали без сети. Комментарий в apps/api/src/shared/idempotency/once.ts («replayed at most a week later») неточен.
7. API (pg-idempotency-repository.purge): удаляются ключи с created_at < (сегодня по UTC - 30 дней) 00:00 UTC, так что ключ живёт не меньше 30 дней с момента создания. Ключ есть только у create (idempotencyKey в variables). PATCH и DELETE без ключа идемпотентны сами по себе (ADR 0008), им возраст не страшен.
<!-- SECTION:NOTES:END -->
