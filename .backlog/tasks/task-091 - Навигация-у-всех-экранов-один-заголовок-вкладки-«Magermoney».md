---
id: TASK-091
title: 'Навигация: у всех экранов один заголовок вкладки «Magermoney»'
status: Done
assignee:
  - '@claude'
created_date: '2026-12-03T20:45:04Z'
updated_date: '2026-12-03T21:01:45Z'
labels:
  - web
  - a11y
dependencies: []
priority: low
type: bug
ordinal: 89000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-087. document.title на всех экранах одинаковый, «Magermoney». В одностраничном приложении заголовок вкладки — то, что читалка объявляет при переходе и что видно в списке вкладок и в истории браузера; одинаковый заголовок нарушает WCAG 2.4.2 (Page Titled). Название экрана уже есть: экран задаёт его через usePageTitle (apps/web/src/shared/layout/page-bar.ts), и верхний бар его показывает.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 У каждого экрана свой заголовок вкладки: название экрана и название приложения
- [x] #2 Экран без названия в баре получает осмысленный заголовок, а не пустой
- [x] #3 Заголовок меняется при переходе и при смене языка
- [x] #4 Тест фиксирует заголовок после перехода
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. RED: test/document-title.test.ts — урезанный корень (корень открывает бар, useDocumentTitle, useScreenFocus; приватные экраны в AppShell, публичные голыми), маршруты-фикстуры с meta.title на реальных ключах. Случаи: экран назвал себя в баре; экран без названия в баре (главная, вход вне шелла) получает имя маршрута; имя, пришедшее с данными, заменяет имя маршрута; смена языка; экран без имени вообще — имя приложения, не пусто; заголовок вкладки уже стоит, когда фокус доходит до h1; бар по-прежнему показывает название, когда бар открыл корень (наблюдение 0004). Плюс router.test.ts: у каждого маршрута с экраном есть meta.title, и ключ есть в ru и en.
2. GREEN: page-bar.ts — providePageBar отдаёт уже открытый выше бар (AppShell без корня, как в тестах экранов, открывает свой); shared/layout/document-title.ts — useDocumentTitle(названное экраном): имя экрана ?? t(route.meta.title) ?? имя приложения, формат через app.tabTitle, следует за locale; типизация RouteMeta.title; router.ts — meta.title у каждого маршрута; App.vue — открыть бар в корне и вызвать useDocumentTitle; locales — app.tabTitle, accounts.detailTitle, income.detailTitle (через humanize-text).
3. Без live-region: вкладку читалка не объявляет, объявляет фокус на h1 (TASK-087); имена совпадают с h1 и пунктами навигации.
4. lint/typecheck/test по web, impeccable-аудит, коммит через /git-commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Реализовано: shared/layout/document-title.ts (useDocumentTitle, один писатель в корне): имя из бара ?? t(route.meta.title) ?? имя приложения, формат app.tabTitle «{screen} — {app}», следует за locale. providePageBar отдаёт бар, открытый выше: App.vue открывает его над обоими макетами, AppShell рендерит его же (без корня, как в тестах экранов, открывает свой). meta.title у всех 26 маршрутов с экраном; новые ключи accounts.detailTitle, income.detailTitle, app.tabTitle. RED: 9 падений с expected '' + router-тест с 26 безымянными маршрутами; GREEN: web 119 файлов / 939 тестов.
ux-patterns: отдельного паттерна заголовка страницы нет (pattern_advisor пуст, поиск дал breadcrumb/navigation-menu). Из navigation-menu взял правило: подпись навигации совпадает с заголовком страницы назначения, у одного места одно имя. Поэтому вкладка берёт то же имя, что бар, h1 и пункт меню (Главная, Счета, План, Цели, Настройки).
Фокус и вкладка не спорят: вкладку никто не объявляет (без live-region), имя называет фокус на h1 из TASK-087. Тест проверяет, что к focusin на h1 document.title уже новый.
humanize-text: 68/70; тире в шаблоне оставлено как разделитель двух частей, имя экрана первым, чтобы узкая вкладка не обрезала то, что отличает экраны.

Живая проверка (vite :5185, свой Playwright, пользователь task091-…@example.com создан и удалён): /sign-in «Вход — Magermoney»; холодный старт / «Главная — Magermoney»; таб-бар → «Счета», «План»; /accounts/new «Новый счёт»; /plan/expenses/new «Новый расход»; несуществующий счёт «Счёт»; /settings «Настройки». Выбор English в настройках сразу дал «Settings — Magermoney», дальше «Accounts», «Home». Ширина 1280: главная «Главная — Magermoney», ссылки в шапке и «назад» меняют заголовок, а фокус встаёт на h1 с тем же именем. API на :3000 не пускает origin :5185 по CORS, поэтому для смены языка ответы API подменял внутри Playwright синтетическим профилем, сервис-воркеры заблокированы. impeccable audit 20/20, находок в изменённом коде нет. Проверки: bun run lint и typecheck — 5/5 задач; bun run test — web 939, api 300, ui 454, domain 132, contracts 52, всё зелёное. Коммит 316651b.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-03T20:59:38Z

---

Вне скоупа, не чинил: <html lang> стоит в index.html как ru и не меняется при смене языка. Живая проверка: после выбора English в настройках document.title стал 'Settings — Magermoney', а document.documentElement.lang остался 'ru'. Читалка будет произносить английский интерфейс русским голосом (WCAG 3.1.1 Language of Page). Чинится там же, где меняется locale: синхронизировать documentElement.lang с i18n.global.locale. Предлагаю отдельной задачей.

---

author: @claude
created: 2026-12-03T21:00:31Z

---

Вне скоупа, не трогал (modules/auth — зона TASK-086): impeccable detect по живой /sign-in выдал две находки. 1) Плейсхолдер you@example.com: контраст 4.2:1 при нужных 4.5:1 (#9a9ea8 на #383a43), помечено как advisory. 2) Словесный знак Magermoney мелким моноширинным текстом стоит отдельной строкой над h1 «Вход» (антипаттерн kicker-above-heading). Обе находки старше этой задачи, мои правки разметку входа не меняли.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
У каждого экрана теперь свой заголовок вкладки в формате «<экран> — Magermoney» (WCAG 2.4.2). Имя берётся из названия, которое экран отдаёт бару через usePageTitle. Если экран бару ничего не даёт (главная, шторки по ссылке, вход, экран, у которого имя ещё грузится), имя берётся из meta.title маршрута; meta.title теперь есть у всех 26 маршрутов с экраном, и тест в router.test.ts это держит. Голое имя приложения остаётся только для экрана, которого никто не назвал. Бар открывается в корне (App.vue) над обоими макетами, поэтому название получает и вход без шелла. AppShell использует этот же бар, свой открывает только когда смонтирован отдельно. document.title пишет один писатель, shared/layout/document-title.ts, и следует за языком интерфейса. Заголовок ничего не объявляет: экран называет фокус на h1 (TASK-087), и к этому моменту заголовок уже стоит, это проверено тестом. Новые строки: app.tabTitle, accounts.detailTitle, income.detailTitle. Проверено: 9 новых тестов document-title плюс тест маршрутов (сначала RED, потом GREEN), полный lint, typecheck и test по монорепо, живая проверка на телефонной и широкой ширине, со сменой языка. Вне скоупа, записано комментариями: <html lang> не меняется при смене языка (WCAG 3.1.1); на /sign-in детектор нашёл контраст плейсхолдера 4.2:1 и надпись над h1.
<!-- SECTION:FINAL_SUMMARY:END -->
