---
id: TASK-091
title: 'Навигация: у всех экранов один заголовок вкладки «Magermoney»'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T20:45:04Z'
updated_date: '2026-12-03T20:51:52Z'
labels:
  - web
  - a11y
dependencies: []
priority: low
type: bug
ordinal: 89000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-087. document.title на всех экранах одинаковый, «Magermoney». В одностраничном приложении заголовок вкладки — то, что читалка объявляет при переходе и что видно в списке вкладок и в истории браузера; одинаковый заголовок нарушает WCAG 2.4.2 (Page Titled). Название экрана уже есть: экран задаёт его через usePageTitle (apps/web/src/shared/layout/page-bar.ts), и верхний бар его показывает.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 У каждого экрана свой заголовок вкладки: название экрана и название приложения
- [ ] #2 Экран без названия в баре получает осмысленный заголовок, а не пустой
- [ ] #3 Заголовок меняется при переходе и при смене языка
- [ ] #4 Тест фиксирует заголовок после перехода
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. RED: test/document-title.test.ts — урезанный корень (корень открывает бар, useDocumentTitle, useScreenFocus; приватные экраны в AppShell, публичные голыми), маршруты-фикстуры с meta.title на реальных ключах. Случаи: экран назвал себя в баре; экран без названия в баре (главная, вход вне шелла) получает имя маршрута; имя, пришедшее с данными, заменяет имя маршрута; смена языка; экран без имени вообще — имя приложения, не пусто; заголовок вкладки уже стоит, когда фокус доходит до h1; бар по-прежнему показывает название, когда бар открыл корень (наблюдение 0004). Плюс router.test.ts: у каждого маршрута с экраном есть meta.title, и ключ есть в ru и en.
2. GREEN: page-bar.ts — providePageBar отдаёт уже открытый выше бар (AppShell без корня, как в тестах экранов, открывает свой); shared/layout/document-title.ts — useDocumentTitle(названное экраном): имя экрана ?? t(route.meta.title) ?? имя приложения, формат через app.tabTitle, следует за locale; типизация RouteMeta.title; router.ts — meta.title у каждого маршрута; App.vue — открыть бар в корне и вызвать useDocumentTitle; locales — app.tabTitle, accounts.detailTitle, income.detailTitle (через humanize-text).
3. Без live-region: вкладку читалка не объявляет, объявляет фокус на h1 (TASK-087); имена совпадают с h1 и пунктами навигации.
4. lint/typecheck/test по web, impeccable-аудит, коммит через /git-commit.
<!-- SECTION:PLAN:END -->
