---
id: TASK-109
title: Локализованные суммы и даты сохраняют точность
status: To Do
assignee: []
created_date: '2026-12-27T12:28:12Z'
labels:
  - phase-6
  - before-design
milestone: m-2
dependencies: []
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 107000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Текущие форматтеры приводят десятичные строки к Number. Нужен единый результат на экране и в доступной подписи.

Спецификация §5. Можно до редизайна. Одна ветка task-109.

Общие файлы и возможные конфликты — apps/web/src/shared/{money,dates}/format.ts, packages/ui/src/components/amount-lockup/format-amount.ts, apps/web/src/modules/rates/ui/MoneyText.vue.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Тест до исправления обнаруживает потерю значащей цифры. Оба пути форматируют без преобразования суммы в number, с правилами округления домена и кодами неоднозначных валют.
- [ ] #2 Проверены RU/EN, знак, группировка, ноль, большие числа, дробная криптовалюта и отсутствие Rate. Смена языка не меняет Money и Display currency.
- [ ] #3 IsoDate даёт тот же день в часовых поясах по обе стороны UTC. Момент показан по местному времени. Смена месяца и года проверена.

<!-- AC:END -->
