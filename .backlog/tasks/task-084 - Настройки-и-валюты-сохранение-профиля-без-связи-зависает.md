---
id: TASK-084
title: 'Настройки и валюты: сохранение профиля без связи зависает'
status: Done
assignee:
  - '@claude'
created_date: '2026-12-03T19:59:23Z'
updated_date: '2026-12-03T20:09:08Z'
labels:
  - web
  - offline
dependencies: []
references:
  - docs/adr/0012-writes-are-online-only-unless-registered.md
priority: medium
type: bug
ordinal: 82000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-076. После ADR 0012 запись профиля стоит в офлайн-очереди (PARKED_OFFLINE): без связи она откладывается до связи и не теряется. Но SettingsPage (имя, язык, валюта) и переключатель порядка валют в CurrenciesPage ждут await update(), а промис не завершится, пока связь не вернётся. На экране настроек кнопка остаётся в состоянии сохранения, и человек не узнаёт, что изменение отложено. Так же было у правки счёта, и TASK-076 починила её через settledOrParked и тост offline.saved.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Без связи изменение профиля на экране настроек и порядок валют сразу показывают, что изменение сохранено на устройстве до связи, а кнопка перестаёт крутиться
- [x] #2 Когда связь вернётся, отложенное изменение профиля уходит на сервер само
- [x] #3 Тесты воспроизводят сохранение без связи на обоих экранах
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. RED: в SettingsPage.test без связи (клиент с defaultQueryOptions, onlineManager offline, PATCH падает сетью) смена имени, языка и аватара показывает тост offline.saved и не тост об ошибке; затем связь возвращается и PATCH уходит сам; счётчик выхода (ADR 0011) видит отложенное изменение («удалить 1 запись»).
2. RED: в CurrenciesPage.test без связи перестановка валют с клавиатуры и смена главной валюты показывают offline.saved; при возврате связи PATCH уходит.
3. GREEN: useProfile().update оборачивает mutateAsync в settledOrParked(…, isPaused) и возвращает WriteOutcome, как useUpdateAccount (3db0ded). mutation-defaults.ts не трогаю (его меняет TASK-079).
4. SettingsPage.save и CurrenciesPage.applySwitch: при outcome === 'parked' тост offline.saved (существующая строка), ошибки как раньше.
5. Сверка с ux-patterns по паттерну тоста/оптимистичного сохранения, /humanize-text для текста (берём существующие строки), /impeccable аудит затронутого UI, money-invariants, lint/typecheck/test по apps/web.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
RED: 4 новых теста (SettingsPage: имя, обход цветов аватара стрелками; CurrenciesPage: порядок валют с клавиатуры, главная валюта) падали без тоста offline.saved, причина правильная. Одна ошибка теста по пути: зашитая строка «you’re back online» не совпадала с локалью (там «you are»), заменил на en.offline.saved до GREEN.
GREEN: useProfile().update возвращает WriteOutcome через settledOrParked(mutateAsync, isPaused), как useUpdateAccount в 3db0ded. SettingsPage.save и CurrenciesPage.applySwitch при 'parked' показывают существующий тост offline.saved. mutation-defaults.ts не трогал.
ADR 0011: тест «counts a change kept on the device before signing out» зелёный и до правки: countUnsentWrites считает pending-мутации по ownerId, отложенная запись профиля несёт ownerId. Проба мутацией (исключить isPaused из счёта) роняет тест: выход происходит сразу без вопроса. Исходник восстановлен.
Кнопки, которая крутится, на этих экранах нет: в SettingsPage ref saving выставляется, но шаблон его не читает; в CurrenciesPage isPending относится к добавлению и удалению валют, не к профилю. Видимый дефект был в другом: изменение не давало никакого отклика и промис висел до связи. Теперь saving сбрасывается и при отложенной записи.
ux-patterns (notification, pattern_advisor пуст): «не складывать конкурирующие тосты в одном месте», «лёгкий отклик для короткого локального действия», «постоянные ошибки отдельно от временных». Принял: тост, а не баннер; id тоста на экран (settings-parked, switch-parked), чтобы серия шагов стрелками обновляла один тост, а не стопку (vue-sonner по id обновляет существующий, проверено по context7). Отказ сервера позже уже ловит UnsavedNotice (ADR 0010, ключ profile-update в describe-unsaved).
Текст: новых строк нет, взял offline.saved, /humanize-text не понадобился.

Проверка: bun turbo lint+typecheck --filter=@magermoney/web зелёные; test --filter=@magermoney/web: 108 файлов, 805 тестов зелёные; prettier --check по изменённым файлам чистый; lint:boundaries-check: 2 правила ок. money-invariants: нарушений нет (ownerId идёт с каждой записью и проверяется assertOwner перед отправкой, поздний отказ после parked попадает в UnsavedNotice через watchUnsavedWrites, счётчик выхода видит запись, логов с данными нет). /impeccable audit по изменению: 20/20, детектор пуст на изменённых файлах при положительном контроле (на заведомо плохом .vue нашёл 2 паттерна). Коммит ad610ba.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-03T20:08:59Z

---

Вне критериев, не чинил:
1. SettingsPage: ref saving выставляется в save(), но шаблон его не читает. Состояния «сохраняется» у записей профиля нет ни на одном экране; либо убрать ref, либо показать его.
2. Без связи тост offline.saved появляется примерно через секунду после действия: до паузы мутация отрабатывает первую задержку повтора (retryDelay по умолчанию), и только потом settledOrParked видит паузу. Так у всех отложенных записей (счета, остатки, переводы), это общее поведение settledOrParked и PARKED_OFFLINE, а не профиля.
3. Живую проверку в браузере не делал: API на :3000 не был запущен. Поведение проверено компонентными тестами на клиенте с defaultQueryOptions приложения.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Профиль без связи больше не висит. useProfile().update оборачивает mutateAsync в settledOrParked и возвращает 'parked' или 'sent', как useUpdateAccount после TASK-076. SettingsPage (имя, язык, аватар) и CurrenciesPage (порядок валют, главная валюта, состав переключателя) при 'parked' показывают существующий тост offline.saved. У тоста id на экран, поэтому серия шагов стрелками обновляет один тост, а не складывает стопку. Отложенная запись уходит сама, когда связь вернётся (очередь PARKED_OFFLINE не менялась). Счётчик перед выходом (ADR 0011) её видит. mutation-defaults.ts не трогал.

Тесты: 5 новых. SettingsPage: имя сохраняется на устройстве и уходит после связи; обход цветов аватара даёт один тост и отправляет шаги по порядку; счётчик выхода считает отложенное изменение (зелёный и до правки, не пустой: проверен пробой мутацией). CurrenciesPage: новый порядок и новая главная валюта сохраняются на устройстве, порядок уходит после связи. Lint, typecheck и все 805 тестов apps/web зелёные; money-invariants без замечаний.

Риски и хвосты в комментарии: неиспользуемый ref saving, тост через ~1 с (общее поведение всех отложенных записей), живая проверка в браузере не делалась (API не был запущен).
<!-- SECTION:FINAL_SUMMARY:END -->
