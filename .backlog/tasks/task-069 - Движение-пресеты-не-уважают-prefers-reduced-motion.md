---
id: TASK-069
title: 'Движение: пресеты не уважают prefers-reduced-motion'
status: Done
assignee:
  - '@claude'
created_date: '2026-12-03T14:58:11Z'
updated_date: '2026-12-03T15:13:03Z'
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
- [x] #1 При prefers-reduced-motion ни один пресет не сдвигает и не масштабирует элементы, остаётся только смена прозрачности или ничего
- [x] #2 Тест проверяет пресеты в режиме уменьшенного движения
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Причина подтверждена в исходниках motion-dom: при reducedMotion="user" animateTarget гасит только ключи из positionalKeys (width/height/top/left/right/bottom + x, y, scale, rotate…). Ключа transform там нет, поэтому строковый transform пресетов анимировался полностью.

Решение: каждый пресет описан функцией от reduce, обе версии строятся один раз, экспортируемый объект отдаёт поля через enumerable getters по живому matchMedia(prefers-reduced-motion). Под reduce transform прибит к положению покоя во всех состояниях, включая exit; прозрачность и тайминги прежние («gentler, not absent», как в шапке presets.ts и withMotionPreference). Строковый transform сохранён, WAAPI-ускорение не теряется. Консьюмеры (v-bind="fadeUp", listStagger(i), sheetUp.initial в QuickActionSheet.vue) не тронуты. Комментарии в presets.ts и у MotionConfig в App.vue исправлены: прежнее обещание, что MotionConfig сам снимает движение, было неверным.

Тесты: packages/ui/test/motion-presets.test.ts. Reduce задаётся через настройку happy-dom (device.prefersReducedMotion), matchMedia не подменяется. Пресеты берутся с публичной поверхности пакета, так что новый пресет попадёт под тест автоматически. RED до правки: 10 падений, все на translateY(8px)/translateY(24px)/scale(0.96), в том числе DOM-тест с настоящим QuickActionSheet внутри <MotionConfig reduced-motion="user">. Контроль без reduce (пресеты двигаются) зелёный. После GREEN 7 мутаций по одной на цель (fadeUp initial, scaleIn initial/exit, sheetUp initial/exit, listStagger, getter) — все пойманы.

ux-patterns MCP: отдельного паттерна про reduced motion нет (search_patterns, pattern_advisor пусто; glossary без термина). Паттерн Modal (Best Practices → Visual Design) советует «subtle transitions to help guide user focus». Принял: под reduce оставляем fade как переход, который ведёт взгляд, и убираем только смещение и масштаб. Остальное в паттерне про фокус и ARIA, к задаче не относится.

Живая проверка (свой Playwright, web на 5177, тестовый пользователь task069-motion@example.com, emulateMedia reducedMotion): с правкой при reduce шит быстрого действия сдвинулся на 0px за 74 кадра, computed transform всё время matrix(1,0,0,1,0,0), opacity 0→1 за 14 кадров; сегмент «Плана» (fadeUp) тоже 0px. Без reduce шит едет на 24px, «План» на 8px. На исходных пресетах при reduce: шит 24px, «План» 8px, то есть баг воспроизведён вживую.

/impeccable audit (по задаче): детектор [] на изменённых файлах, 12/12 по затронутым измерениям, одна P3 вынесена в комментарий.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-03T15:11:59Z

---

За рамками задачи: при reduced motion в приложении два разных ответа на одну настройку. CSS-движение (index.css, catch-all 0.01ms; docs/design/direction.md: «prefers-reduced-motion обнуляет все токены длительности… мгновенно») становится мгновенным, а пресеты motion-v по своей шапке и по withMotionPreference сохраняют короткий fade (150–240ms). Оба варианта допустимы по WCAG 2.3.3 и проходят критерий этой задачи, но direction.md обещает мгновенно. Стоит выбрать одно и записать в direction.md. Не чинил.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Пресеты движения из packages/ui/src/motion теперь сами выполняют prefers-reduced-motion. Причина бага: MotionConfig reduced-motion="user" (motion-dom) отключает анимацию только у позиционных ключей (x, y, scale, top…), а пресеты анимируют transform строкой ради WAAPI-ускорения, и такую анимацию он пропускал. Каждый пресет теперь описан функцией от reduce. Обе версии строятся один раз, поля отдаются getters по живому matchMedia в момент чтения. Под reduce transform стоит в положении покоя во всех состояниях, включая exit; fade и тайминги прежние. Экраны и QuickActionSheet.vue не менялись. Комментарии в presets.ts и у MotionConfig в App.vue исправлены.

Проверка: packages/ui/test/motion-presets.test.ts, 24 теста. До правки 10 падали на translateY(8px)/translateY(24px)/scale(0.96), в том числе DOM-тест с настоящим шитом внутри MotionConfig. Контроль без reduce проходит, 7 мутаций по одной на цель пойманы. bun run lint и bun run typecheck зелёные по 5 пакетам. bun run test: contracts 52, api 300, domain 132, ui 386, web 539; ui и web прогнаны без кэша. Живая проверка в Playwright (emulateMedia reduce, web на 5177): шит сдвинулся на 0px за 74 кадра при fade 0→1, сегмент «Плана» тоже 0px. Без reduce шит едет на 24px, «План» на 8px. На исходных пресетах при reduce было 24px и 8px.

Риски и follow-up: пресет, сохранённый в переменную при setup, а не прочитанный в рендере, не узнает о смене настройки посреди сессии (сейчас таких мест нет; предупреждение в комментарии к followingPreference в presets.ts, коммит e246313). В комментарий вынесено расхождение: CSS при reduce мгновенный (direction.md), пресеты motion-v сохраняют короткий fade.
<!-- SECTION:FINAL_SUMMARY:END -->
