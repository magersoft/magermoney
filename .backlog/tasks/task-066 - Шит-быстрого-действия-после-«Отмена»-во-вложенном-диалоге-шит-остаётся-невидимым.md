---
id: TASK-066
title: >-
  Шит быстрого действия: после «Отмена» во вложенном диалоге шит остаётся
  невидимым
status: Done
assignee:
  - '@claude'
created_date: '2026-12-01T16:06:27Z'
updated_date: '2026-12-03T14:55:11Z'
labels:
  - web
  - ui
dependencies: []
references:
  - packages/ui/src/components
type: bug
ordinal: 64000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-064. Когда внутри QuickActionSheet открывается AlertDialog (удаление записи остатка, удаление расхода в ExpenseSheet) и пользователь жмёт «Отмена», шит остаётся открытым, но невидимым: opacity 0, translateY 24px. Экран затемнён, выйти можно только по Escape или тапу по фону. Причина, по наблюдению агента: reka-ui переключает pointer-events у слоя шита при открытии и закрытии вложенной модалки, перерисовка заново накладывает стартовый стиль motion-v sheetUp.initial, а анимация повторно не запускается. Место правки — packages/ui QuickActionSheet.vue.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 После «Отмена» во вложенном диалоге шит снова видим и интерактивен
- [x] #2 Поведение проверено и в RecordBalanceSheet, и в ExpenseSheet
- [x] #3 Регрессионный тест ловит невидимый шит
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Воспроизвести и подтвердить причину (happy-dom с хостом на шаблоне, как в RecordBalanceSheet/ExpenseSheet; затем живой Chromium).
2. Регрессионный тест в packages/ui/test/quick-action.test.ts: шит + соседний AlertDialog в хосте на шаблоне; после прибытия шита открыть диалог, нажать «Отмена» — панель видима (opacity 1, translateY(0)) и принимает касания (pointer-events не none). Тест должен упасть на текущем коде по этой причине.
3. Починка в QuickActionSheet.vue: развернуть обёртку по гайду reka-ui — DialogContent/DialogOverlay as-child снаружи, Motion внутри, чтобы стиль слоя reka приходил в Motion как attrs и Motion сам собирал style из актуальных значений. Пресеты sheetUp/fade не меняются.
4. После зелёного — мутационная проверка: вернуть старую обёртку и убедиться, что тест краснеет.
5. Проверить потребителей: RecordBalanceSheet и ExpenseSheet (тесты apps/web + живой Chromium в Playwright на порту 5176), плюс что «+», перевод и поступление открываются и закрываются как раньше.
6. /impeccable по затронутому UI, ux-patterns по паттерну bottom sheet/модалки, money-invariants не нужен (нет сумм/дат/запросов), lint/typecheck/test, коммит через /git-commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Причина подтверждена (happy-dom, хост на скомпилированном шаблоне — как в приложении). Motion as-child оборачивает DialogContent и при первом рендере кладёт в vnode стиль из sheetUp.initial (opacity 0, translateY(24px)). Анимация потом пишет в element.style напрямую, без перерендера Vue. Когда открывается соседний AlertDialog, DismissableLayer шита пересчитывает свой pointer-events и перерисовывается сам; Vue патчит style целиком и снова ставит стартовые значения из устаревших attrs. Motion этого не видит (его onVnodeUpdated висит на vnode DialogContent, а обновился вложенный DismissableLayer) и не перерисовывается. Шит пропадает уже при открытии диалога, а не только после «Отмена»; после «Отмена» pointer-events возвращается в auto, а opacity остаётся 0. Подложка (fade) сейчас не страдает: её стиль reka не меняет, но схема та же. Пробник с render-функцией не воспроизводит баг: динамические слоты заставляют перерисоваться весь шит, и Motion отдаёт актуальные значения.

Красный тест: packages/ui/test/quick-action.test.ts «is still there, and still takes taps, after a question over it is cancelled». На старом коде падает с opacity 0 / translateY(24px) и при открытом вопросе, и после «Отмена» (проверено отдельно, с отключённой промежуточной проверкой).
Починка: DialogOverlay/DialogContent as-child снаружи, Motion внутри (как в гайде reka-ui по анимации, проверено через context7). v-if="props.open" перенесён на сами примитивы: без него шит снимает Presence из reka на макрозадачу позже, и фокус возвращается к триггеру не в том же тике (ломал существующий тест фокуса). Пресеты sheetUp/fade не менялись.
Мутации: (1) старая обёртка из HEAD — регрессионный тест краснеет; (2) комментарий внутри as-child без v-if даёт предупреждение Vue «Runtime directive used on component with non-element root node» на пути закрытия: v-show из reka не доходит до панели. Это записано в комментарии шаблона.
packages/ui: 362/362, eslint и vue-tsc чистые.

Потребители: в apps/web/test/RecordBalanceSheet.test.ts тест «keeps the entry and the sheet when the deletion is cancelled» раньше проверял только, что шит есть в DOM (так баг и проскочил). Теперь он проверяет, что шит нарисован (opacity 1, translateY(0px)) и принимает касания (pointer-events auto). В apps/web/test/ExpenseFormPage.test.ts добавлен тот же сценарий для ExpenseSheet. На старом шите оба красные с opacity 0 / translateY(24px), на починенном зелёные. Остальные 6 падений RecordBalanceSheet на старом шите — каскад (упавший тест не размонтирует шит), по отдельности они зелёные.
Живой Chromium (Playwright, свой API-wrapper на 3066 + vite на 5176, пользователь task066-…@example.com). Старый шит: при открытом вопросе и после «Отмена» computed opacity 0, matrix(…, 0, 24); покадрово шит пропадает за ~40 мс. Починенный: opacity 1 и matrix(1,0,0,1,0,0) на всём пути, в ленте кадров одно значение 1.00, elementFromPoint по центру кнопки попадает в шит, trial-click по полю суммы и по «Сохранить» проходит. То же в RecordBalanceSheet и ExpenseSheet. «+»: расход → перевод → поступление открываются видимыми; Escape закрывает и возвращает фокус на «+»; крестик закрывает; свайп вниз (CDP touch) закрывает. Прибытие не изменилось: старый и новый код дают 0→1 и 24→0 px монотонно, без перелёта, ~190 мс видимого движения.
ux-patterns (Modal): паттерн требует крестик + Escape, ловушку фокуса и возврат фокуса, role=dialog с меткой. Принял как чек-лист: атрибуты панели на старом и новом коде совпадают (role=dialog, aria-labelledby, tabindex=-1, data-state, проброс $attrs); после «Отмена» фокус возвращается на «Удалить» внутри шита; Escape и возврат фокуса на «+» подтверждены вживую. check_accessibility и review_code по шаблону замечаний не дали (статические проверки, ничего не верифицируют).
money-invariants не запускал: дифф не трогает суммы, даты, user-запросы и многотабличные записи.

Коммит adfdd91 fix(ui): keep the quick-action sheet drawn under a nested confirmation. Полная проверка перед коммитом: bun run lint 5/5, bun run typecheck 5/5, bun run test 6/6 (contracts 52, api 300, domain 132, ui 362, web 539). После lint-staged (prettier переформатировал одну строку теста) затронутые тесты перепрогнаны: 23 + 20 зелёные. Аудит /impeccable: 19/20, детектор без замечаний, обе находки P2 существовали до починки и записаны комментариями.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-03T14:51:13Z

---

Вне скоупа TASK-066, не чинил. При prefers-reduced-motion: reduce (Playwright reducedMotion: 'reduce', matchMedia в странице = true) шит «+» всё равно приезжает со сдвигом 24px: покадрово translateY 24→0 и opacity 0→1 за ~190 мс. Так и на HEAD, и с починкой, то есть это не регрессия. При этом в packages/ui/src/motion/presets.ts сказано, что MotionConfig reduced-motion="user" в App.vue убирает трансформацию и оставляет только затухание. Похоже, motion-v сокращает только позиционные шорткаты (x/y/scale), а пресеты пишут transform целой строкой, так что заявленная деградация не срабатывает ни для одного пресета (fadeUp, scaleIn, sheetUp, listStagger). Стоит завести отдельную задачу.

---

author: @claude
created: 2026-12-03T14:52:42Z

---

Вне скоупа, не чинил. У QuickActionSheet пропадает aria-describedby, даже когда передан description: :aria-describedby="props.description ? undefined : ''" при наличии описания отдаёт undefined, и mergeProps затирает им descriptionId от reka. На HEAD так же (атрибуты панели на старом и новом коде сравнены, совпадают). Из-за этого DialogDescription (например, имя счёта в RecordBalanceSheet) не связан с диалогом, и скринридер не зачитывает его при открытии. Похоже, нужно не передавать атрибут вовсе, когда описание есть.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Шит быстрого действия больше не пропадает под вложенным подтверждением. Причина подтвердилась, гипотеза TASK-064 оказалась верной по сути: Motion снаружи DialogContent клал в стиль слоя первый кадр прибытия (opacity 0, 24px). Когда над шитом открывался AlertDialog, reka перерисовывал слой ради pointer-events, Vue записывал этот устаревший стиль обратно, и ничего не возвращало шит. Шит пропадал уже при открытии вопроса и оставался невидимым после «Отмена».

Починка в packages/ui QuickActionSheet.vue: DialogOverlay/DialogContent as-child снаружи, Motion внутри, как в гайде reka-ui по анимации. v-if остался на примитивах, поэтому закрытие и возврат фокуса работают как раньше. Пресеты движения и атрибуты панели не менялись.

Проверка: регрессионный тест в packages/ui (хост на скомпилированном шаблоне) на старом коде красный с opacity 0 / translateY(24px), на новом зелёный. Тесты RecordBalanceSheet и ExpenseFormPage теперь проверяют, что шит нарисован и принимает касания, а не просто есть в DOM. Живой Chromium до и после: в RecordBalanceSheet и ExpenseSheet шит виден на всём пути «Удалить → Отмена», касания попадают в шит. «+» с переключением на перевод и поступление, Escape, крестик и свайп работают, прибытие не изменилось. lint/typecheck/test по монорепо зелёные.

Вне скоупа, записано комментариями: (1) при reduced motion шит всё равно едет на 24px — пресеты с transform-строкой не деградируют, так и на HEAD; (2) aria-describedby у шита пропадает, когда передано описание, так и на HEAD.
<!-- SECTION:FINAL_SUMMARY:END -->
