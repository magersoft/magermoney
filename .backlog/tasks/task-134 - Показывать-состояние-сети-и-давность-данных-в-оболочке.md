---
id: TASK-134
title: Показывать состояние сети и давность данных в оболочке
status: Done
assignee: []
created_date: '2026-12-27T12:49:41Z'
updated_date: '2026-12-28T00:49:26Z'
labels:
  - redesign
  - после дизайна
milestone: m-3
dependencies:
  - TASK-132
  - TASK-115
references:
  - docs/design/ux-redesign-plan-2026-12.md
  - docs/design/direction.md
ordinal: 132000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Находки S-3. Различить доступный кэш и первое открытие без сети. Состояние сети не подменяет возраст курса.

После дизайна. Внешняя зависимость — принятое направление design-direction и доступная в базе реализация затронутых образцов. Ветка task-134. После изоляции кэша TASK-115, до TASK-120 и TASK-127. С TASK-116 развести изменения AccountApp по времени. Сохранить результат TASK-131.

Общие файлы и возможные конфликты — app/AccountApp.vue, shared/layout/{AppShell,ScreenNotice}, shared/query/screen-state.ts, modules/accounts/ui/AccountDetailPage, modules/unsaved/ui/UnsavedNotice, apps/web/src/locales/{ru,en}.json и тесты этих экранов.

Источник — ux-audit a95a1cc, docs/design/ux-audit-2026-12.md. Правила проверки и порядок с фазой 6 — в приложенной карте.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 S-3. Собрать PWA, загрузить данные и отключить сеть до первой записи. На каждом приватном экране видна постоянная отметка офлайна. Время последнего успешного получения подписано по локали, при неизвестном времени нет выдуманной даты.
- [x] #2 Не открывавшийся ранее счёт без кэша объясняет отсутствие данных, без бесконечной загрузки. У ранее открытого счёта виден доступный снимок. Восстановление сети и повтор обновляют состояние.
- [x] #3 Отметка не перекрывает Unsaved notice и не меняет порядок очереди. При смене владельца и на публичном экране нет сведений старого владельца. TASK-120 дополнительно проверяет скрытие под замком.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. shared/api/connection.ts: the state of the connection (online, offline, unreachable) and when each answer was received, taken from the query cache events, so an optimistic patch never counts as an answer.
2. app/ConnectionMark.vue: one line in the empty padding under the bar, so nothing moves; a pause before it shows and before it goes; the state is announced once, the time is plain text.
3. The app asks again by itself while the server is silent.
4. Notices: one card at a time (unsaved, PIN, update); an account card rises only when no notice stands above it.
5. StoredNote and refreshFailed say only what the mark does not.
6. Unit tests first, e2e on the built PWA in Chromium and WebKit, direction.md, screenshots.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Готово к независимому ревью, не слито. Одна строка о связи и давности данных в пустых 24 px под шапкой (app/ConnectionMark.vue), время из ответов сервера (shared/api/connection.ts), плашка на экране всегда одна, нахлёст карточки счёта закрыт. Проверено: Vitest 3230/3230, связанные e2e в Chromium и WebKit. Два сценария упали под нагрузкой и прошли отдельно: entity-forms:129, first-run:274. Не проверено: настоящий телефон, VoiceOver, холодный запуск без сети в WebKit.

Правки после независимого ревью сделаны (fd7a02ed), main ba293e15 влита, ждёт короткой перепроверки, не слито.
- Время в строке считается по запросам самого экрана; то, что держит оболочка, не в счёт.
- Старые данные перечитываются по возрасту раз в минуту; под замком и в фоне опроса нет.
- Чтение ждёт ответа 12 с, медленному адресу в следующий раз даётся больше; запись не обрывается.
- Ответ сервера снимает ошибочное «Нет сети»; обновление доступно и в списке «Не сохранилось».

Правки после повторного ревью (6bc52457).
- Сказать и бросить разделены: через 12 с молчания строка и повтор, запрос идёт дальше, бросаем через 60 с молчания. Тело большого ответа качается один раз.
- Повтор присоединяется к живому запросу. После возврата из фона пропавший запрос задан заново молча.
- Старые данные при отказе сервера: сразу, потом через 1, 2, 5, 15 минут, по одному запросу. Молчащий сервер раз в 15 с.
- Форма поступления и перевода (TASK-155) узнаёт о молчании в те же 12 с.
- Полный e2e: 356 из 357. Упал device-lock.spec.ts в WebKit: сценарий изображал обрыв событием, а сервер отвечал. Теперь сеть отключается по-настоящему, 20 из 20.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Под шапкой одна строка: нет сети, сервер не отвечает или данные давно не обновлялись, со временем последнего ответа. Медленный сервер слышен с первого запроса: экран готов тогда же, когда и до этой задачи, запросов столько же. Проверено: Vitest веб 3697 из 3697, lint, типы, границы, полный e2e в Chromium и WebKit, замеры на 5, 13, 20, 40 с и холодном старте 14 с. Не проверено: настоящий телефон, VoiceOver, холодный старт API на Vercel.
<!-- SECTION:FINAL_SUMMARY:END -->
