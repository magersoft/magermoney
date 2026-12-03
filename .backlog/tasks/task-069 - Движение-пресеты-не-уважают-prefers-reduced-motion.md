---
id: TASK-069
title: 'Движение: пресеты не уважают prefers-reduced-motion'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T14:58:11Z'
updated_date: '2026-12-03T15:04:08Z'
labels:
  - ui
  - a11y
  - motion
dependencies: []
references:
  - packages/ui/src/motion/presets.ts
type: bug
ordinal: 67000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-066. Пресеты из packages/ui/src/motion, у которых transform задан строкой, не деградируют через MotionConfig: при включённом «Уменьшить движение» шит быстрого действия всё равно выезжает на 24px, и так же ведут себя остальные пресеты. Для людей, которых укачивает от анимации, это прямой вред, а docs/design/direction.md обещает спокойное движение.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 При prefers-reduced-motion ни один пресет не сдвигает и не масштабирует элементы, остаётся только смена прозрачности или ничего
- [ ] #2 Тест проверяет пресеты в режиме уменьшенного движения
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Причина: motion-dom при reducedMotion="user" отключает анимацию только у позиционных ключей (x, y, scale, top…; positionalKeys в motion-dom/render/utils/keys-position). Пресеты пишут transform строкой (ради WAAPI-ускорения, см. шапку presets.ts), такого ключа в списке нет, поэтому MotionConfig в App.vue их не гасит, и шит выезжает на 24px.

1. Тест сначала (packages/ui/test/motion-presets.test.ts): в happy-dom с prefersReducedMotion=reduce каждый экспортируемый пресет (fadeUp, scaleIn, sheetUp, fade, listStagger(i)) держит transform в покое во всех состояниях (initial/animate/exit), а opacity по-прежнему меняется. Позитивный контроль: без reduce fadeUp/scaleIn/sheetUp двигаются. Плюс DOM-проверка: <Motion v-bind="preset"> внутри <MotionConfig reduced-motion="user"> монтируется без сдвига (inline transform в покое). Убедиться, что тест падает до правки из-за translateY(8px/24px)/scale(0.96), а не из-за чего-то ещё.
2. presets.ts: пресет собирается функцией от reduce (обе версии строятся один раз), экспортируемый объект отдаёт поля через getters по живому matchMedia(prefers-reduced-motion). Консьюмеры не меняются: v-bind="fadeUp", sheetUp.initial и listStagger(i) читают значения во время рендера. Под reduce transform прибит к положению покоя, прозрачность и тайминги прежние («gentler, not absent»). Строковый transform остаётся, ускорение не теряем. withMotionPreference без изменений по контракту.
3. Шапку presets.ts и комментарий у MotionConfig в apps/web/src/app/App.vue исправить: обещание «motion-v drops the transform half» было неверным.
4. Живая проверка в своём Playwright (порт 5177), emulateMedia reducedMotion reduce: при открытии шита быстрого действия transform в каждом кадре в покое. Позитивный контроль без reduce: шит едет.
5. ux-patterns MCP по паттерну reduced motion, /impeccable аудит затронутого движения, lint/typecheck/test по ui и web.
<!-- SECTION:PLAN:END -->
