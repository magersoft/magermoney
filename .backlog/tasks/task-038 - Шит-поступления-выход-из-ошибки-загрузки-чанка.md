---
id: TASK-038
title: 'Шит поступления: выход из ошибки загрузки чанка'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-19T13:24:00Z'
updated_date: '2026-12-01T16:04:30Z'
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
- [ ] #1 Ошибка загрузки чанка показывается в шите, а не врезкой внизу страницы
- [ ] #2 Шит закрывается, и флаг ожидания сбрасывается
- [ ] #3 После закрытия повторное нажатие пробует загрузить чанк снова
- [ ] #4 Тест воспроизводит отказ загрузки и закрытие шита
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
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Сделано: shared/layout/lazy-component.ts (useLazyComponent: idle/loading/failed/ready + slow после 200 мс; после отказа повторный load() снова зовёт загрузчик; не-чанковые ошибки уходят в console.error, чтобы фраза про обновление не прятала баг) и shared/layout/SheetFallback.vue (обычный нижний Sheet: крестик, Escape, тап мимо, свайп; слот под сегмент; загрузка = скелетон с role=status, отказ = SheetDescription с role=alert и кнопка «Обновить страницу»). OperationSheet грузит InflowSheet через useLazyComponent, когда open && type=inflow, и до прихода чанка рисует SheetFallback с тем же сегментом. LOADING_DELAY_MS теперь экспортируется из route-fallback.
Тесты: quick-actions.test.ts — 7 новых, все падают на HEAD и проходят сейчас; lazy-component.test.ts — 5, мутации («липкий» отказ, без задержки) ловятся.
ux-patterns (Modal, Loading Indicator): крестик + Escape обязательны, фокус-трап и возврат фокуса — даёт reka; у диалога заголовок; закрытие тапом мимо допустимо, потому что терять нечего; загрузка — polite live region, ошибка — alert. Принято всё.
Тексты прошли humanize-text: «…и форма откроется» заменено, потому что после перезагрузки шит сам не открывается; вторым выходом названа смена операции в сегменте.
<!-- SECTION:NOTES:END -->
