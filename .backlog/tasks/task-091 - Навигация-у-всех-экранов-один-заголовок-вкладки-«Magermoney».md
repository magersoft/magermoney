---
id: TASK-091
title: 'Навигация: у всех экранов один заголовок вкладки «Magermoney»'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T20:45:04Z'
updated_date: '2026-12-03T20:46:57Z'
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
