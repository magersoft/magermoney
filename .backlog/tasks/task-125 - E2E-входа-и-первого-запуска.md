---
id: TASK-125
title: E2E входа и первого запуска
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-27T12:30:20Z'
updated_date: '2026-12-28T03:17:00Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-114
  - TASK-122
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 123000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Проверить реальный тестовый callback и жизненный цикл мастера на собранной PWA для новых и вернувшихся пользователей.

Спецификация §6.1. После принятия нового дизайна в затронутых экранах. Одна ветка task-125.

Общие файлы и возможные конфликты — apps/web/e2e/{smoke,first-use}.spec.ts, apps/web/e2e/fixtures/**.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Chromium проходит вход по тестовой ссылке с безопасным возвратом и отказ при неверном коде. Нет подмены сессии в этом сценарии.
- [x] #2 Проверены все шаги, возврат, двойное нажатие, пропуск, повтор через настройки, перезагрузка до и после записи и отсутствие дубликатов.
- [x] #3 Отдельные фикстуры существующего профиля, одного legacy Snapshot и только ручного курса при пустой дате обходят мастер. Проверены офлайн и поздний ответ.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Ревизия: каждая часть критерия → тест → порча кода. 2. Дописать только то, чего нет. 3. Время полного e2e, ускорение без потери сценариев. 4. Прогоны ×5, полный e2e, отчёт.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Ветка task-125. Новое: e2e/sign-in.spec.ts:6 (настоящее письмо, без подмены сессии), first-run.spec.ts:375 (перезагрузка после записи). Остальное уже закрывали first-run.spec.ts:69, :93, :207, :224, :249, :274, :310 и pg-onboarding.test.ts:115 (существующий профиль, один legacy Snapshot, только ручной курс): уровнем ниже надёжно, в браузере не дублируется. Порча: снятая проверка адреса возврата, двойного нажатия, позднего ответа, признаков legacy и ручного курса роняет тесты.
<!-- SECTION:NOTES:END -->
