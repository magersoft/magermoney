---
id: TASK-213
title: Цвета банков и платёжных сервисов
status: Done
assignee: ['@codex']
created_date: '2026-12-30T10:20:35Z'
updated_date: '2026-12-30T20:24:03Z'
labels: [web, design]
references: [docs/design/accounts.md]
dependencies: []
priority: high
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Знакомый цвет помогает найти банк в списке, на Главной и при записи операции. Название и сумма остаются читаемыми в обеих темах.

<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [x] #1 Справочник содержит хотя бы 40 банков и сервисов. Узнаём точные варианты названий, в том числе кириллицей.
- [x] #2 Счёт сохраняет выбранный цвет, прочие банки сохраняют места в очереди. Полоса разделяет соседние оттенки.
- [x] #3 На всех экранах одна палитра. Акцент на тёмной карте виден в том числе в полосе. Чернила проходят проверку с бликом и без него.
- [x] #4 Проверены обе темы, размеры телефона и предел стартовых файлов.

<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->

Исходные цвета взяты с официальных сайтов. В таблице приведён исходный sRGB до подбора контраста.

| Банк или сервис          | Цвет              | Источник                                                                                                                                                     |
| ------------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Alfa-Bank                | #ef3124           | [color-red-brand](https://github.com/alfa-laboratory/core-components/blob/master/packages/vars/src/colors.css)                                               |
| American Express         | #006fcf           | [сайт](https://www.americanexpress.com/)                                                                                                                     |
| Bank of America          | #e31837           | [значок](https://www.bac-assets.com/pa/global-assets/1.0/graphic/favicon.ico)                                                                                |
| Barclays                 | #00aeef           | [значок](https://www.barclays.co.uk/content/dam/icons/favicons/barclays/favicon.ico)                                                                         |
| BCA                      | #0060af           | [значок](https://pustaka.bca.co.id/public-assets/favicon-bca.png?v=1782729730356)                                                                            |
| bunq                     | #008145           | [значок](https://framerusercontent.com/images/ziGDZruFQDclo0tQlc6TKONVk.png)                                                                                 |
| Bybit                    | #121214 и #f7a600 | [стили](https://www.bybit.com/static/homepage/_next/static/css/d15a96adad69877e.css)                                                                         |
| Caixa Geral de Depósitos | #0072c6           | [msapplication-TileColor](https://www.cgd.pt/Particulares/Pages/Particulares_v2.aspx)                                                                        |
| Capital One              | #013d5b           | [сайт](https://www.capitalone.com/)                                                                                                                          |
| Cash App                 | #00e013           | [сайт](https://cash.app/)                                                                                                                                    |
| Chase                    | #005eb8           | [сайт](https://www.chase.com/)                                                                                                                               |
| Citi                     | #056dae           | [сайт](https://www.citi.com/)                                                                                                                                |
| Coinbase                 | #0052ff           | [значок](https://www.coinbase.com/favicon.ico)                                                                                                               |
| Commonwealth Bank        | #fed508           | [значок](https://www.commbank.com.au/content/dam/commbank/commBank-logo.svg)                                                                                 |
| Crypto.com               | #000f3f           | [значок](https://crypto.com/favicon.ico)                                                                                                                     |
| DBS                      | #ee1818           | [сайт](https://www.dbs.com.sg/index/default.page)                                                                                                            |
| E*TRADE                  | #6633cc           | [значок](https://cdn2.etrade.net/1/26022716140.0/aempros/content/dam/etrade/retail/en_US/images/global/logos/etrade-from-morgan-stanley-logo-dark-theme.svg) |
| Fidelity                 | #368727           | [значок](https://www.fidelity.com/favicon.ico)                                                                                                               |
| HSBC                     | #db0011           | [значок](https://www.hsbc.com/apple-touch-icon.png)                                                                                                          |
| ING                      | #ff6200           | [значок](https://ing.com/webfiles/1796242409331/images/ing-logo.svg)                                                                                         |
| Klarna                   | #ffa8cd           | [значок](https://www.klarna.com/favicon.ico)                                                                                                                 |
| Kraken                   | #4a1ba4           | [значок](https://assets-cms.kraken.com/files/51n36hrp/facade/12abbf65966782e8a892b6b10565e5e8a6060da8.ico)                                                   |
| Lloyds Bank              | #11b67a           | [сайт](https://www.lloydsbank.com/)                                                                                                                          |
| MetaMask                 | #fa4b00           | [сайт](https://metamask.com/)                                                                                                                                |
| Millennium bcp           | #d1005d           | [сайт](https://www.millenniumbcp.pt/)                                                                                                                        |
| Monzo                    | #ff4f40           | [сайт](https://monzo.com/)                                                                                                                                   |
| N26                      | #48ac98           | [значок](https://n26.com/_build/logo-256x256.png)                                                                                                            |
| Nickel                   | #ff5f00           | [логотип](https://nickel.eu/sites/default/files/logos/logo-nickel-PT_1.svg)                                                                                  |
| Nordea                   | #00009f           | [значок](https://www.nordea.com/themes/custom/nordea_theme/favicon.ico)                                                                                      |
| Nubank                   | #820ad1           | [значок](https://nubank.com.br/favicon.ico)                                                                                                                  |
| Openbank                 | #dc0949           | [сайт](https://www.openbank.es/)                                                                                                                             |
| PayPal                   | #003088           | [значок](https://www.paypal.com/favicon.ico)                                                                                                                 |
| Raiffeisen               | #fff215           | [значок](https://www.raiffeisen.at/resources/rbg/logos/favicon.png)                                                                                          |
| RBC                      | #003399           | [значок](https://www.rbcroyalbank.com/favicon.ico)                                                                                                           |
| Robinhood                | #ccff00           | [сайт](https://robinhood.com/int/en/)                                                                                                                        |
| Santander                | #ec0000           | [сайт](https://www.santander.com/en/home)                                                                                                                    |
| SoFi                     | #00a2c7           | [сайт](https://www.sofi.com/)                                                                                                                                |
| Square                   | #006aff           | [сайт](https://squareup.com/us/en)                                                                                                                           |
| Starling Bank            | #321e37           | [сайт](https://www.starlingbank.com/)                                                                                                                        |
| Stripe                   | #533afd           | [значок](https://stripe.com/favicon.ico)                                                                                                                     |
| TD Bank                  | #43b02a           | [значок](https://www.td.com/content/dam/tdct/images/navigation-header-and-footer/td-logo-mobile.png)                                                         |
| Trust Wallet             | #0500ff           | [сайт](https://trustwallet.com/)                                                                                                                             |
| U.S. Bank                | #001e79           | [сайт](https://www.usbank.com/index.html)                                                                                                                    |
| Venmo                    | #008cff           | [значок](https://www.paypalobjects.com/venmocmsnodeweb/brand-assets/favicons/favicon_64x64.png)                                                              |
| Visa                     | #1434cb           | [значок](https://www.visa.pt/content/dam/VCOM/Brand/favicon.ico)                                                                                             |
| Wells Fargo              | #d71e28           | [значок](https://www.wellsfargo.com/favicon.ico)                                                                                                             |
| Western Union            | #ffdd00           | [значок](https://www.westernunion.com/content/dam/wu/logo/favicon-48x48.ico)                                                                                 |
| Westpac                  | #dc241f           | [значок](https://www.westpac.com.au/favicon.ico)                                                                                                             |
| Wise                     | #9fe870           | [значок](https://wise.com/public-resources/assets/icons/wise-personal/favicon.png)                                                                           |
| Zelle                    | #6d1ed4           | [сайт](https://www.zelle.com/)                                                                                                                               |

Проверили 50 названий. У каждого сохранили тон OKLCH. Светлота даёт контраст не ниже 5,75 без блика и 4,5 с ним. Насыщенность при необходимости уменьшили, чтобы остаться в sRGB. Все двенадцать обычных цветов отстоят от каждой фирменной заливки больше чем на 0,055 в OKLab.

На смешанном списке сравнили два обычных банка с версией до изменений. Оба сохранили цвет. Если пропустить занятое место в очереди, тест падает. В обеих темах проверены ширины 360, 390 и 430. В Chromium и WebKit проверены цвет в полосе и списке, свой цвет счёта, выбор счёта, обновление остатков, первый запуск, форма, экран счёта и Главная без сети. Справочник загружается вместе с палитрой. Стартовые файлы занимают 392 776 Б из 395 000 Б.

<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->

Выпущено в `82d62cff0649d7cf7a5e716bfadac4e0de35bd74`.

1. `bank-colours.test.ts` проверяет 50 названий, точные совпадения и варианты на кириллице.
2. На смешанном списке сверены ручной цвет и позиции двух обычных банков. При пропуске занятой позиции тест падает.
3. В Chromium и WebKit сравнили полосу, список и карту. Контраст текста с бликом не ниже 4,5, без него не ниже 5,75.
4. Снимки в двух темах на 360, 390 и 430 px и замер стартовых файлов при сборке.

<!-- SECTION:FINAL_SUMMARY:END -->
