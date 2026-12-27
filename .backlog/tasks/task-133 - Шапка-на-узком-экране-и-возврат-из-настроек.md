---
id: TASK-133
title: Шапка на узком экране и возврат из настроек
status: To Do
assignee: []
created_date: '2026-12-27T12:49:37Z'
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

- [ ] #1 N-2, X-7. На 320 проверить шапки всех доступных маршрутов RU и EN, включая длинное действие счёта и валюты. Нет пересечений, обрезки и многоточий. Добавление валюты доступно в одном месте.
- [ ] #2 N-6. На 320 и 390 в настройках видны полный заголовок и «Назад». Проверить возврат из профиля и прямой вход без истории с безопасным переходом домой.
- [ ] #3 Смонтировать экраны в AppShell. Проверить имена кнопок, один слот действия, фокус, доступность назад и прежнюю навигацию широкого окна.

<!-- AC:END -->
