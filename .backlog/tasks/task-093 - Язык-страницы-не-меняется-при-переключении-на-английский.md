---
id: TASK-093
title: Язык страницы не меняется при переключении на английский
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T21:04:27Z'
updated_date: '2026-12-03T21:06:52Z'
labels:
  - web
  - a11y
dependencies: []
priority: medium
type: bug
ordinal: 91000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-091 (комментарий в TASK-091). В apps/web/index.html прописано <html lang="ru">, и при смене языка в настройках атрибут остаётся ru. Экранная читалка читает английский интерфейс русским голосом на всех экранах; это WCAG 3.1.1 (уровень A). Язык интерфейса задаёт vue-i18n (apps/web/src/app/i18n).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Атрибут lang у страницы совпадает с языком интерфейса при старте и сразу после переключения языка
- [ ] #2 Тест фиксирует lang после смены языка
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Найти, откуда берётся локаль на холодном старте: i18n.ts стартует с 'ru', index.html — lang="ru"; язык из профиля применяет только SettingsPage при открытии (вне скоупа — комментарием).
2. Один писатель <html lang>: watchEffect в app/i18n.ts, привязанный к единственному экземпляру i18n, который ставит приложение. Срабатывает при создании экземпляра (до первого экрана, без мигания) и в том же flush, что и перерисовка текста при смене языка. Так же, как document-title.ts держит title, но в app/: локаль принадлежит composition root, shared/ туда не дотягивается.
3. TDD: сначала test/document-lang.test.ts на реальном экземпляре (lang = ru при старте, en после смены и обратно) и тест в SettingsPage.test.ts (выбор языка в настройках доходит до lang). Убедиться, что падают по правильной причине (lang пустой), потом код.
4. index.html оставить с lang="ru": это язык до загрузки скрипта и совпадает со стартовой локалью.
5. ux-patterns: проверка a11y по языку страницы; money-invariants не нужен (нет сумм, дат, запросов). lint, typecheck, test по web.
<!-- SECTION:PLAN:END -->
