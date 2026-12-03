---
id: TASK-071
title: 'Нижние шиты: описание для читалок и русская подпись «Закрыть»'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T15:06:30Z'
updated_date: '2026-12-03T15:23:42Z'
labels:
  - ui
  - a11y
dependencies: []
references:
  - packages/ui/src/components/sheet/SheetContent.vue
type: bug
ordinal: 69000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-070. Тот же класс дыр, что TASK-070 закрыла в QuickActionSheet, остался у других шитов: ManualRateSheet.vue и PeriodSheet.vue рендерят SheetContent без описания и без явного отказа от aria-describedby, поэтому остаётся висящий id и reka-ui пишет предупреждение в консоль (оно видно и в stderr swipe-dismiss.test.ts); SheetFallback.vue при загрузке передаёт пустой aria-describedby; у SheetContent.vue скрытая подпись кнопки закрытия «Close» по-английски в русском интерфейсе.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 У ManualRateSheet, PeriodSheet и SheetFallback нет висящего или пустого aria-describedby, reka-ui не предупреждает
- [x] #2 Подпись кнопки закрытия шита переводится вместе с интерфейсом
- [x] #3 Тесты проверяют атрибуты и подпись
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. packages/ui SheetContent: проп closeLabel со значением по умолчанию 'Close' (packages/ui не знает про vue-i18n), sr-only подпись кнопки закрытия берётся из него. Сначала падающий тест в packages/ui/test (новый sheet-content.test.ts): подпись по умолчанию, подпись из пропа; плюс регресс-проверки, что явный отказ aria-describedby=undefined проходит через SheetContent (нет атрибута, reka молчит), а SheetDescription связывается.
2. swipe-dismiss.test.ts: фикстура голого SheetContent без описания — явный отказ aria-describedby=undefined, как в шитах приложения; спай console.warn, чтобы предупреждение reka не вернулось в stderr.
3. apps/web: ManualRateSheet и PeriodSheet — :aria-describedby="undefined" (описания у них нет; приём уже принят в MarkField/AvatarSheet/AccountsFilterSheet), SheetFallback в загрузке — undefined вместо пустой строки; в состоянии ошибки reka связывает SheetDescription сама. Сначала падающий тест в apps/web/test (новый sheet-a11y.test.ts): атрибут, отсутствие предупреждения, имя кнопки закрытия «Закрыть».
4. Все SheetContent в apps/web с крестиком (ещё MarkField, LinkAccountSheet, AvatarSheet, AccountsFilterSheet, ValuationSheet) получают :close-label="t('sheet.close')" — ключ уже есть в обеих локалях, новой копии нет. Тест-страж по исходникам: каждый SheetContent в apps/web/src либо передаёт close-label, либо прячет крестик.
5. ux-patterns по паттерну модального нижнего шита, /impeccable аудит затронутого, lint/typecheck/test по ui и web, коммиты через /git-commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
TDD-цикл пройден по каждому срезу, RED по правильной причине:
- packages/ui/test/sheet-content.test.ts: подпись по умолчанию Close, подпись из closeLabel (RED: Close вместо Закрыть), явный отказ aria-describedby=undefined снимает атрибут без предупреждения, SheetDescription связывается; позитивный контроль — без описания и без отказа reka предупреждает, значит спай слышит.
- swipe-dismiss.test.ts: спай console.warn в блоке шитов (RED: warn вызван 1 раз в двух тестах), фикстура SheetContent получила явный отказ; stderr чистый.
- apps/web/test/sheet-a11y.test.ts: ManualRateSheet, PeriodSheet, SheetFallback(loading) — нет aria-describedby, reka молчит, крестик «Закрыть» (RED: 5 из 6); SheetFallback(failed) указывает на alert с текстом ошибки (регресс-страж, был зелёным).
- apps/web/test/sheet-close-label.test.ts: страж по исходникам — каждый SheetContent в apps/web/src либо передаёт :close-label="t('sheet.close')", либо прячет крестик (RED ровно на MarkField, AccountsFilterSheet, ValuationSheet, LinkAccountSheet, AvatarSheet). Парсер тега проверен на AccountsFilterSheet, где атрибут стоит после обработчика со стрелкой.
- Новой копии нет: ключ sheet.close уже есть в ru/en.

ux-patterns (Modal: pattern_advisor, get_pattern Accessibility/Best Practices/Localization/Testing, check_accessibility на отрендеренной разметке PeriodSheet и SheetFallback): принял — подписи крестика и ARIA-строки переводятся вместе с интерфейсом (Localization), диалог подписан через aria-labelledby на заголовок, описание связывается только если оно есть на экране. check_accessibility проблем не нашёл (эвристика, WCAG не подтверждает). Не принял совет ставить aria-modal=true: reka закрывает фон через hideOthers (aria-hidden на остальном), это вне задачи.
/impeccable audit: детектор по 9 затронутым файлам — []; оценка 18/20, единственная находка P2 — крестик SheetContent 28px (вынесено комментарием, не чинил). Визуально ничего не менялось (sr-only текст и атрибуты), поэтому живой браузер не поднимал: атрибуты и подписи проверены тестами в DOM.
money-invariants не запускал: дифф не трогает суммы, даты, user-запросы и многотабличные записи (только атрибуты разметки и подпись).
Проверки: bun run lint — 5/5 successful; bun run typecheck — 5/5 successful; bun run test — 6/6 successful (api 300, contracts 52, domain 132, ui 393, web 617). Прогон test --force по ui и web: 0 вхождений «Missing `Description`» в выводе. Страж close-label проверен мутантом (парсер без учёта кавычек — контрольный тест падает).
Коммиты: 178770e fix(ui), 1602513 fix(web).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-03T15:21:11Z

---

Вне скоупа (не чинил): крестик в packages/ui SheetContent.vue — DialogClose с Button size="icon-sm", это 28px. Выше минимума WCAG 2.5.8 (24px), но ниже 44px, которые держат крестики QuickActionSheet и SheetFallback. Касается всех шитов, где крестик рисует SheetContent: ManualRateSheet, PeriodSheet, MarkField, AccountsFilterSheet, ValuationSheet, LinkAccountSheet, AvatarSheet. Нашёл при аудите /impeccable.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Шиты больше не указывают читалке на несуществующее описание, а крестик называется по-русски.

Что изменилось:
- packages/ui SheetContent: проп closeLabel (по умолчанию Close — пакет не знает про vue-i18n), им подписан sr-only текст крестика.
- ManualRateSheet и PeriodSheet: явный отказ :aria-describedby="undefined" (описания у них нет), как уже сделано в MarkField, AvatarSheet и AccountsFilterSheet. SheetFallback при загрузке передаёт undefined вместо пустой строки; при ошибке reka по-прежнему связывает alert.
- Все семь шитов apps/web с крестиком передают :close-label="t('sheet.close')"; ключ уже был в ru/en, новой копии нет.
- Фикстура swipe-dismiss.test.ts тоже отказывается от описания, поэтому предупреждение reka ушло из stderr.

Проверено: новые тесты packages/ui/test/sheet-content.test.ts, apps/web/test/sheet-a11y.test.ts и страж по исходникам apps/web/test/sheet-close-label.test.ts — каждый сначала падал по нужной причине. Полные lint, typecheck и test по монорепо зелёные; предупреждений Missing Description в выводе тестов ui и web — 0.

Риски и продолжение: крестик SheetContent 28px, меньше 44px у остальных крестиков приложения — записано комментарием, не чинил. Страж close-label читает исходники: шит, собранный без шаблона (через h()), он не увидит.
<!-- SECTION:FINAL_SUMMARY:END -->
