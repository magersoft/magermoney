---
id: TASK-133
title: Шапка на узком экране и возврат из настроек
status: In Progress
assignee: []
created_date: '2026-12-27T12:49:37Z'
updated_date: '2026-12-27T17:44:25Z'
labels:
  - redesign
  - после дизайна
milestone: m-3
dependencies:
  - TASK-132
references:
  - docs/design/ux-redesign-plan-2026-12.md
  - docs/design/direction.md
ordinal: 131000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Находки N-2, N-6, X-7. Единое правило для заголовка, кнопки назад и единственного действия. Длинное действие может стать значком с локализованным доступным именем.

После дизайна. Внешняя зависимость — принятое направление design-direction и доступная в базе реализация затронутых образцов. Ветка task-133. До правок Settings в TASK-116 и TASK-121. Согласовать общие слоты с TASK-120, не добавлять обработчики экранов в AppHeader.

Общие файлы и возможные конфликты — shared/layout/{AppHeader,AppShell,page-bar.ts}, modules/profile/ui/SettingsPage, modules/currencies/ui/CurrenciesPage, test/{AppHeader,SettingsPage,CurrenciesPage}.test.ts, apps/web/src/locales/{ru,en}.json и тесты этих экранов.

Источник — ux-audit a95a1cc, docs/design/ux-audit-2026-12.md. Правила проверки и порядок с фазой 6 — в приложенной карте.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 N-2, X-7. На 320 проверить шапки всех доступных маршрутов RU и EN, включая длинное действие счёта и валюты. Нет пересечений, обрезки и многоточий. Добавление валюты доступно в одном месте.
- [x] #2 N-6. На 320 и 390 в настройках видны полный заголовок и «Назад». Проверить возврат из профиля и прямой вход без истории с безопасным переходом домой.
- [x] #3 Смонтировать экраны в AppShell. Проверить имена кнопок, один слот действия, фокус, доступность назад и прежнюю навигацию широкого окна.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Снять шапки всех маршрутов до правок (320, 390, RU, EN, 200 %). 2. AppHeader: сетка из трёх мест без абсолютного заголовка, действие в узкой шапке становится значком, который объявляет экран. 3. «Назад» в настройках только на телефоне, запасной путь домой заменяет запись истории. 4. Из шапки валют убрать «Добавить валюту»: добавление есть первой строкой. 5. Тесты экранов внутри AppShell и e2e-замер шапок в Chromium и WebKit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Ветка task-133 (89e76dfb, 5e31ec89). Замер шапки: 31 маршрут, ru и en, 320 и 390, 100 % и 200 %: было 9 и 25 нарушений из 124, стало 0 и 0. e2e/top-bar.spec.ts в Chromium и WebKit, test/top-bar-screens.test.ts монтирует экраны в AppShell. Широкое окно по снимкам не изменилось. Ждёт независимого ревью и слияния.
<!-- SECTION:NOTES:END -->
