/**
 * `@magermoney/ui` — the design system. Depends on Vue and the Tailwind family
 * only; it must never import `@magermoney/domain` or `@magermoney/contracts`.
 *
 * Import `@magermoney/ui/styles` once in the consuming app for the tokens, and
 * load Golos Text + IBM Plex Mono there too (see docs/design/direction.md).
 */

import type { IconifyJSON } from '@iconify/types';
import { addCollection } from './icons/registry';
import subset from './icons/subset.json';

/*
 * Registering up front is what makes every currency mark render offline, with no
 * request to the Iconify API — a requirement for the PWA, and the reason
 * CurrencyIcon works inside a service-worker-served shell.
 *
 * The subset is built at development time by `bun run icons:build` from the
 * resolver's own tables, so an icon can never be resolvable but unregistered,
 * and the two ~1.1MB collections never reach a consumer's bundle.
 */
for (const collection of Object.values(subset)) {
  addCollection(collection as unknown as IconifyJSON);
}

export { cn } from './lib/utils';

/* For the composition root: where sheets, menus and dialogs are drawn. */
export { ConfigProvider, DialogPortal as Portal } from 'reka-ui';

export * from './components/ui/button';
export { default as LiveAnnouncer } from './components/pending/LiveAnnouncer.vue';
export { default as PendingLine } from './components/pending/PendingLine.vue';
export { default as PendingRing } from './components/pending/PendingRing.vue';
export { PENDING_AFTER, PENDING_FOR, usePendingLook } from './lib/pending';
export { announce } from './lib/announce';
export * from './components/ui/input';
export * from './components/ui/select';
export * from './components/ui/card';
export * from './components/ui/sheet';
export * from './components/ui/sonner';
export * from './components/ui/skeleton';
export { default as SkeletonFields } from './components/skeleton-shapes/SkeletonFields.vue';
export { default as SkeletonHead } from './components/skeleton-shapes/SkeletonHead.vue';
export { default as SkeletonLine } from './components/skeleton-shapes/SkeletonLine.vue';
export { default as SkeletonRows } from './components/skeleton-shapes/SkeletonRows.vue';
export * from './components/ui/badge';
export * from './components/ui/separator';
export * from './components/ui/dropdown-menu';
export * from './components/ui/alert-dialog';
export * from './components/ui/switch';
export * from './components/ui/combobox';

export { default as MoneyInput } from './components/money-input/MoneyInput.vue';
export { parseAmountInput, formatAmountInput } from './components/money-input/parse';

export { default as PercentInput } from './components/percent-input/PercentInput.vue';
export { percentToFraction, fractionToPercent } from './components/percent-input/percent';

export { default as SegmentedControl } from './components/segmented-control/SegmentedControl.vue';
export type { SegmentedOption } from './components/segmented-control/types';

export { default as KindPicker } from './components/kind-picker/KindPicker.vue';
export type { KindOption } from './components/kind-picker/types';

/* Tabs, not a segmented control: each one opens a panel, and names it. */
export { default as TabBar } from './components/tab-bar/TabBar.vue';
export type { TabItem } from './components/tab-bar/types';

/* Pull a list down to reload it. Wraps content; the page keeps the scrolling. */
export { default as PullToRefresh } from './components/pull-to-refresh/PullToRefresh.vue';
export {
  pullOffset,
  pullPhase,
  pullProgress,
  PULL_THRESHOLD,
  PULL_MAX,
} from './components/pull-to-refresh/pull';
export type { PullPhase } from './components/pull-to-refresh/pull';

export { default as DayOfMonthPicker } from './components/day-of-month-picker/DayOfMonthPicker.vue';
export { default as ProgressRule } from './components/progress-rule/ProgressRule.vue';

export { default as RouteLoading } from './components/async-fallback/RouteLoading.vue';
export { default as RouteError } from './components/async-fallback/RouteError.vue';

/* The signature lockup. Every amount on every screen is set through it. */
export { default as AmountLockup } from './components/amount-lockup/AmountLockup.vue';
export { default as HeroAmount } from './components/amount-lockup/HeroAmount.vue';
export {
  amountEms,
  formatAmountLockup,
  resolveCurrencySymbol,
  lockupLabel,
  plainAmount,
  spokenAmount,
} from './components/amount-lockup/format-amount';
export type {
  AmountLocale,
  AmountLockupOptions,
  AmountLockupParts,
  AmountVariant,
} from './components/amount-lockup/format-amount';

/*
 * Hiding amounts. Everything above hides itself; these are for what a screen
 * draws or does by itself (`lib/amount-privacy.ts`).
 */
export {
  AMOUNT_MASK,
  amountsHidden,
  bindAmountPrivacy,
  hiddenAmountLabel,
  revealFirst,
} from './lib/amount-privacy';
export type { AmountPrivacy } from './lib/amount-privacy';
export { default as HiddenField } from './components/hidden-field/HiddenField.vue';
export { useHiddenField } from './components/hidden-field/use-hidden-field';

/* What a press on a form's button does around the form's own check. */
export { askUnfinished, focusFirstInvalid } from './lib/form-press';
/* Whether the app may put the cursor in a field by itself: one rule for all of them. */
export { byTouch, focusField, mayPutCursor } from './lib/cursor';
export { default as AmountFigure } from './components/amount-figure/AmountFigure.vue';

/*
 * The account card and its two layouts. The card is built once here because the
 * home strip and the accounts stack are the same object seen twice.
 */
export { default as AccountCard } from './components/account-card/AccountCard.vue';
export { default as AccountColorPicker } from './components/account-card/AccountColorPicker.vue';
export { default as AccountKindMark } from './components/account-card/AccountKindMark.vue';
export type { AccountKindName } from './components/account-card/kind-mark';
export { BANK_BRANDS } from './components/account-card/bank-brands';
export { BANK_FILLS, GRAPHITE } from './components/account-card/bank-fills';
export { currencyFill, CURRENCY_FILLS } from './components/account-card/currency-fill';
export { currencyHue, CURRENCY_TINT_ORDER } from './components/account-card/currency-tint';
export {
  cardFill,
  cardFillStyle,
  fillForHue,
  contrastOn,
  luminance,
  CARD_INK,
  ACCOUNT_COLORWAYS,
  ACCOUNT_COLORWAY_FILLS,
} from './components/account-card/palette';
export type { AccountColorway, CardFill, CardInk } from './components/account-card/palette';
export type { AccountCardItem } from './components/account-card/types';

/*
 * The mark of a goal or an asset: an emoji or an initial on a card-palette
 * colour, and the two radio groups that choose it.
 */
export { default as MarkDisc } from './components/mark/MarkDisc.vue';
export { default as MarkPicker } from './components/mark/MarkPicker.vue';
export type { MarkPickerLabels } from './components/mark/MarkPicker.vue';

/*
 * The chips. The filter row states what a screen of numbers is filtered by and
 * lets a filter be dropped where it is read; the category chip is the palette
 * a budget or an expense picks from.
 */
export { default as FilterChip } from './components/chip/FilterChip.vue';
export { default as FilterChipRow } from './components/chip/FilterChipRow.vue';
export { default as CategoryChip } from './components/chip/CategoryChip.vue';
export type { FilterChipItem, CategoryChipItem } from './components/chip/types';

/*
 * The statistics tile: a month's income or spending with what it did against
 * the month before. The badge is the only coloured thing on it.
 */
export { default as StatTile } from './components/stat-tile/StatTile.vue';
export { formatDelta, deltaTone, deltaDirection } from './components/stat-tile/delta';
export type { DeltaTone } from './components/stat-tile/delta';

/*
 * The fields of a form, all in one shell (docs/design/direction.md, «Поля и
 * формы»). A control none of the rows covers goes inside `FormField`; nothing
 * else in a form draws its own label, edge or error. `CurrencySelect` and
 * `CountrySelect` below wear the same shell.
 */
export { default as FormField } from './components/field-row/FormField.vue';
export type { FieldControl } from './components/field-row/shell';
export { default as FieldNote } from './components/field-row/FieldNote.vue';
export { default as FieldRow } from './components/field-row/FieldRow.vue';
export { default as InputRow } from './components/field-row/InputRow.vue';
export { default as NoteRow } from './components/field-row/NoteRow.vue';
export { default as SelectRow } from './components/field-row/SelectRow.vue';
export type { SelectRowOption } from './components/field-row/SelectRow.vue';
export { default as MoneyRow } from './components/field-row/MoneyRow.vue';
export { default as PercentRow } from './components/field-row/PercentRow.vue';
export { default as SwitchRow } from './components/field-row/SwitchRow.vue';
export { default as FieldPair } from './components/field-row/FieldPair.vue';

/*
 * The quick action: the amounts worth one tap, and the
 * sheet that puts the amount first — the reference's answer to how long it takes
 * to write an expense down.
 */
export { default as QuickAmountGrid } from './components/quick-action/QuickAmountGrid.vue';
export { default as QuickActionSheet } from './components/quick-action/QuickActionSheet.vue';
export { provideSheetSwitch, useSheetStart } from './components/quick-action/sheet-switch';

/*
 * The two most repeated rows in the app, and the card that groups them. Every
 * list of movements is made of the first; every budget screen, of the second.
 */
export { default as TransactionRow } from './components/row/TransactionRow.vue';
export { default as CategoryRow } from './components/row/CategoryRow.vue';
export { default as RowGroup } from './components/row/RowGroup.vue';

/*
 * The donut: the only chart in the app, in its two roles — a period split by
 * category, and a budget against its limit. The legend is exported beside it
 * because a screen can lay it out itself, never because the ring can do without
 * one.
 */
export { default as DonutChart } from './components/donut/DonutChart.vue';
export { default as DonutLegend } from './components/donut/DonutLegend.vue';
export {
  layoutDonut,
  segmentHue,
  segmentStyle,
  progressPercent,
  DONUT_CIRCUMFERENCE,
  DONUT_GAP,
  DONUT_MIN_ARC,
  DONUT_RADIUS,
  DONUT_STROKE,
} from './components/donut/segments';
export type { DonutArc } from './components/donut/segments';
export type { DonutSegment } from './components/donut/types';

export { default as CurrencyIcon } from './components/currency-icon/CurrencyIcon.vue';
export {
  resolveCurrencyIcon,
  CORE_FIAT_FLAG,
  EAGER_FLAGS,
  fiatFlag,
  CRYPTO_KNOWN,
} from './components/currency-icon/resolve-icon';
export type { CurrencyIconInput, ResolvedIcon } from './components/currency-icon/resolve-icon';
export { COUNTRY_CODES } from './components/currency-icon/countries';
export { loadCountryFlags, countryFlagsReady } from './icons/country-flags';

/* Where an account is held: the flag, and the list of 257 places behind it. */
export { default as CountrySelect } from './components/country-select/CountrySelect.vue';
export { default as CountryFlag } from './components/country-select/CountryFlag.vue';
export { filterCountries } from './components/country-select/filter';
export { default as CurrencySelect } from './components/currency-select/CurrencySelect.vue';
export { filterCurrencies, groupCurrencies } from './components/currency-select/filter';
export type { CurrencyGroup, CurrencyOption } from './components/currency-select/filter';
export type { CountryOption } from './components/country-select/filter';

export {
  fadeUp,
  scaleIn,
  fade,
  sheetUp,
  listStagger,
  columnRise,
  withMotionPreference,
  EASE_OUT_QUART,
  slideFrom,
} from './motion/presets';
export type { MotionPreset } from './motion/presets';

export { TOAST_AUDIENCE_KEY, useToast } from './lib/use-toast';
export { takePassingToasts, untilNextSheet } from './lib/passing-toasts';
export { dropToasts } from './lib/drop-toasts';
