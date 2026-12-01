---
id: TASK-038
title: 'Шит поступления: выход из ошибки загрузки чанка'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-19T13:24:00Z'
updated_date: '2026-12-01T19:27:40Z'
labels:
  - tech-debt
  - web
dependencies: []
references:
  - docs/discovery/phase-3-execution-ledger.md
type: bug
ordinal: 36000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено при финальном ре-ревью фазы 3. Когда чанк InflowSheet не загружается, QuickActions рисует RouteError прямо внизу страницы, а флаг inflowWanted не сбрасывается — единственный выход, который остаётся пользователю, это перезагрузка, которую предлагает сам RouteError. Нужен отказоустойчивый вид в форме шита, который можно закрыть.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Ошибка загрузки чанка показывается в шите, а не врезкой внизу страницы
- [x] #2 Шит закрывается, и флаг ожидания сбрасывается
- [x] #3 После закрытия повторное нажатие пробует загрузить чанк снова
- [x] #4 Тест воспроизводит отказ загрузки и закрытие шита
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Контекст: с TASK-060 QuickActions больше не держит inflowWanted — «+» открывает OperationSheet, а InflowSheet в нём грузится через routeComponent. При отказе чанка RouteError рисуется в слоте #fab внизу страницы, не зависит от open, и сегмента для смены вида операции в нём нет: шит не закрыть, «+» не работает до перезагрузки. Аналог флага inflowWanted сейчас — open (quickOpen в App.vue).

1. Тесты сначала (red): quick-actions.test.ts — отказ чанка показывается в диалоге-шите, а не внутри страницы; закрытие (крестик и Escape) эмитит update:open=false и убирает шит; повторное открытие снова вызывает загрузчик и показывает форму, когда чанк пришёл; «Обновить страницу» зовёт pageReloader.reload. Юнит-тест для useLazyComponent: повтор после отказа и задержка перед индикатором загрузки.
2. shared/layout/lazy-component.ts — useLazyComponent(loader): состояния idle/loading/failed/ready и флаг slow после 200 мс. defineAsyncComponent не годится: его errorComponent получает только { error }, без open и сегмента.
3. shared/layout/SheetFallback.vue — обычный нижний Sheet из @magermoney/ui (Escape, тап мимо, крестик, свайп вниз): заголовок, слот для сегмента, загрузка (скелетон + sr-only) или ошибка (role=alert + «Обновить страницу»).
4. OperationSheet: InflowSheet через useLazyComponent; загрузка, когда open и выбран inflow; пока чанка нет — SheetFallback с тем же сегментом, чтобы можно было уйти в расход или перевод.
5. Локали ru/en: строки для формы, которая не загрузилась (через humanize-text).
6. Вне скоупа — в комментарии: TransferSheet на экране счёта грузится голым defineAsyncComponent без запасного вида.

7. Добавлено по итогам живой проверки: retryingImport — Chromium запоминает неудавшийся import() и при повторе не идёт в сеть, поэтому повтор запрашивает названный браузером адрес с новым query t.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Сделано: shared/layout/lazy-component.ts (useLazyComponent: idle/loading/failed/ready + slow после 200 мс; после отказа повторный load() снова зовёт загрузчик; не-чанковые ошибки уходят в console.error, чтобы фраза про обновление не прятала баг) и shared/layout/SheetFallback.vue (обычный нижний Sheet: крестик, Escape, тап мимо, свайп; слот под сегмент; загрузка = скелетон с role=status, отказ = SheetDescription с role=alert и кнопка «Обновить страницу»). OperationSheet грузит InflowSheet через useLazyComponent, когда open && type=inflow, и до прихода чанка рисует SheetFallback с тем же сегментом. LOADING_DELAY_MS теперь экспортируется из route-fallback.
Тесты: quick-actions.test.ts — 7 новых, все падают на HEAD и проходят сейчас; lazy-component.test.ts — 5, мутации («липкий» отказ, без задержки) ловятся.
ux-patterns (Modal, Loading Indicator): крестик + Escape обязательны, фокус-трап и возврат фокуса — даёт reka; у диалога заголовок; закрытие тапом мимо допустимо, потому что терять нечего; загрузка — polite live region, ошибка — alert. Принято всё.
Тексты прошли humanize-text: «…и форма откроется» заменено, потому что после перезагрузки шит сам не открывается; вторым выходом названа смена операции в сегменте.

Состояние на паузе (лимит использования): весь web-набор зелёный (84 файла, 448 тестов), typecheck и lint чистые, prettier применён. Не закоммичено.
Живая проверка (Playwright, vite :5175, чанк income заблокирован через route.abort): шит-заглушка появляется и закрывается по Escape. НО повтор после разблокировки в настоящем Chromium форму не показал (таймаут ожидания inflow-form). Похоже, браузер кэширует неудавшийся динамический import того же URL, и повторный import() отказывает без сети. Это нужно разобрать до сдачи (AC#3): проверить счётчик запросов в $SCRATCHPAD/check.mjs; если причина в кэше модулей, то при повторе грузить с cache-busting query или полагаться на «Обновить страницу».
Осталось: разобрать повтор в браузере, /impeccable, коммит через /git-commit, финализация задачи, merge_ready координатору. Вне скоупа для комментария: TransferSheet на экране счёта (голый defineAsyncComponent без запасного вида).

Повтор в браузере: в Chromium неудавшийся import() того же URL отказывает сразу, без сети (замер: 0 запросов при повторе). Добавлен retryingImport в shared/layout/lazy-component.ts: после отказа, в котором браузер назвал адрес (Chromium, Firefox), повтор идёт на тот же адрес с новым query t; Safari адреса не называет — тогда обычный import(). Живой прогон после правки (Playwright, Chromium, vite :5175, income заблокирован, потом разблокирован): шит-заглушка с alert, фокус на крестике, Escape закрывает и возвращает фокус на «+», повторное «+» — 1 запрос модуля и форма поступления. Тёмная тема и состояние загрузки проверены скриншотом.
/impeccable audit: 19/20, детектор пуст. P3, оставлено намеренно: подложка обычного Sheet (black/10 + blur) светлее подложки QuickActionSheet (ink/40). Подложку задаёт общий SheetOverlay для всех шитов.
money-invariants не нужен: суммы, даты, пользовательские запросы и записи в несколько таблиц не затронуты.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-01T19:25:15Z

---

Вне скоупа: на экране счёта TransferSheet грузится голым defineAsyncComponent (apps/web/src/modules/accounts/ui/AccountDetailPage.vue:97) без запасного вида. Если чанк transfers пропал после деплоя, кнопка перевода молча ничего не открывает. Можно переиспользовать useLazyComponent + retryingImport + SheetFallback из этой задачи.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Отказ загрузки формы поступления теперь показывается шитом, а не блоком внизу страницы.

Что изменилось:
- shared/layout/SheetFallback.vue — обычный нижний Sheet: крестик, Escape, тап мимо, свайп; слот под сегмент; загрузка — скелетон (role=status) после 200 мс; отказ — описание диалога с role=alert и кнопка «Обновить страницу».
- shared/layout/lazy-component.ts — useLazyComponent (idle/loading/failed/ready + slow) и retryingImport: после отказа повтор идёт на адрес, названный браузером, с новым query t, потому что Chromium запоминает неудавшийся модуль и без этого в сеть не идёт.
- OperationSheet грузит InflowSheet, когда open и выбран inflow; до прихода чанка рисует SheetFallback с тем же сегментом, так что расход и перевод доступны без перезагрузки. Аналог старого inflowWanted — open, при закрытии он сбрасывается в false.
- Строки sheet.* в ru/en (через humanize-text).

Проверка:
- quick-actions.test.ts: 7 новых тестов (шит вместо врезки, закрытие крестиком и Escape со сбросом open, повтор загрузки, сегмент, медленный чанк, перезагрузка); все падают на исходном коде.
- lazy-component.test.ts: 8 тестов; мутации «липкий отказ» и «без задержки» ловятся.
- Живой Chromium (Playwright, vite :5175, income заблокирован, потом разблокирован): шит с alert, фокус на крестике, Escape закрывает и возвращает фокус на «+», повторное «+» — 1 запрос модуля и форма. Тёмная тема и загрузка проверены скриншотом.
- После git merge main: turbo lint/typecheck/test по @magermoney/web — 86 файлов, 468 тестов; vite build проходит.
- /impeccable audit 19/20, детектор пуст.

Риски и последующая работа:
- Safari не называет адрес в ошибке, поэтому там повтор — обычный import(); если Safari тоже запоминает отказ, поможет только «Обновить страницу».
- P3: подложка обычного Sheet светлее, чем у QuickActionSheet.
- Комментарий в задаче: TransferSheet на экране счёта грузится без запасного вида.
<!-- SECTION:FINAL_SUMMARY:END -->
