---
id: TASK-107
title: API определяет первый запуск и запоминает завершение
status: Done
assignee: []
created_date: '2026-12-27T12:27:58Z'
updated_date: '2026-12-27T12:48:10Z'
labels:
  - phase-6
  - before-design
milestone: m-2
dependencies: []
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 105000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Пустой профиль и импорт с незаполненной датой сейчас неразличимы. Нужен свежий ответ сервера без чтения всей истории браузером.

Спецификация §2.1. Можно до редизайна. Одна ветка task-107.

Общие файлы и возможные конфликты — apps/api/src/modules/profiles/**, apps/api/src/app.ts, packages/contracts/src/{profile,index}.ts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [x] #1 Контракт POST /me/onboarding, OpenAPI и тесты маршрута различают check и finish, отклоняют чужой идентификатор, время клиента и запрос без авторизации.
- [x] #2 Интеграционный тест на пустом профиле со стартовыми валютами получает offer. Каждый вид данных из §2.1 отдельно даёт done, включая архив и один legacy Snapshot. Чужие строки не влияют.
- [x] #3 Завершение, повтор после потери ответа и конкурентные check/finish сохраняют первую дату в профиле. Устаревший ответ из кэша не участвует.

<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->

Проверить контракт и маршрут через HTTP и OpenAPI. В одной транзакции заблокировать профиль и проверить наличие данных владельца. Проверить каждую группу записей, изоляцию и гонки на локальном Postgres.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->

Проверены 89f11c4 и 42c19c1 на ветке task-107. Статус In Progress до независимого ревью.

1. В apps/api команда `node_modules/.bin/vitest run test/profiles.test.ts` прошла 22/22. До реализации упало семь проверок. В OpenAPI проверены обязательное тело, допустимые действия, обе ветки ответа и авторизация. Маршрут отвергает лишние поля с 400, без авторизации отвечает 401, при отсутствии профиля 404. В packages/contracts команда `bun run test` прошла 60/60, включая соответствие состояния и даты.
2. В apps/api команда `bun run --env-file=.env.local test:integration test/integration/pg-onboarding.test.ts` прошла 19/19. Проверены триггер и стартовые валюты, общий курс, 14 отдельных вариантов собственных и чужих данных, в том числе архивный счёт, завершившийся источник, только ручной курс и один legacy Snapshot. У дочерних записей есть обязательные родители того же владельца по составным внешним ключам. Проверка EXISTS по родителям учитывает и их, не читая историю. После удаления последнего курса дата осталась.
3. Та же команда проверила потерю ответа, повтор finish, параллельные check и finish с разными часами и блокировку профиля. Без FOR UPDATE проверка NOWAIT упала, после восстановления прошла. На localhost веб 5186 обращается к API 3186. HTTP-проверка подтвердила CORS, no-store, offer, finish, повтор, check и дату в GET /me. В собранной PWA временный сценарий Playwright подтвердил, что при сохранённом в кэше GET /me с null повторный POST возвращает done с первой датой и сам не попадает в кэш.

Дополнительно прошли `bun run lint --force` и `bun run typecheck --force` (по 5/5), `bun run lint:boundaries-check` (2/2), `bun run test` в apps/api (438/438), `bun run build --force` (2/2, предупреждение Vite о размере чанков). Полный набор `node_modules/.bin/vitest run --config task-107.integration.config.ts --maxWorkers=3` прошёл 173/173 на локальном Supabase без сброса. Временная конфигурация наследовала vitest.integration.config.ts и добавляла уникальный префикс тестовым пользователям. После очистки осталось 0.

В apps/web команда `bun run test:e2e --config=task-107.playwright.config.ts --workers=1 --reporter=list` прошла 2/3 на Vite preview. Вместо отсутствующего Chromium 1243 использован установленный Chrome. Закрытие месяца и проверка кэша прошли. В smoke.spec.ts:194 главная учла поступление, а карточка Beta после перехода показывала остаток до него. Причина не установлена, финальный шаг переключения валюты не выполнен. Экран счетов и веб-клиент не менялись. Временные проверки, конфигурации и серверы убраны.

Существующие поле профиля и единица работы достаточны. Миграция и новый ADR не требуются. Обновление клиентского профиля после завершения относится к мастеру TASK-122.

Независимое ревью 9dde668 одобрило слияние. Замечание по Cache-Control исправлено в 5d7490b. До исправления шесть проверок падали из-за отсутствующего заголовка на 400 и 401. После переноса заголовка перед авторизацией и валидацией `node_modules/.bin/vitest run test/profiles.test.ts` прошёл 22/22, включая 200, 400, 401 и 404. После обновления от локальной main (45dee23) на 4123a33 повторно прошли `bun run lint --force` и `bun run typecheck --force` (по 5/5 без кэша), `bun run lint:boundaries-check` (2/2), `bun run test` в apps/api (438/438) и packages/contracts (60/60), `bun run --env-file=.env.local test:integration test/integration/pg-onboarding.test.ts` в apps/api (19/19). Тестовые пользователи удалены.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->

POST /me/onboarding отличает новый профиль от импорта, проверяет только данные владельца и сохраняет первую дату завершения при повторных и параллельных запросах. Ответы, включая ошибки, получают no-store. Все три критерия проверены, повторные проверки после ревью прошли. Мастер и обновление профиля в клиенте входят в TASK-122. Отдельно остаётся сбой smoke.spec.ts:194 с устаревшим остатком на карточке счёта.
<!-- SECTION:FINAL_SUMMARY:END -->
