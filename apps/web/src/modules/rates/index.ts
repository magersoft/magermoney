import { defineAsyncComponent } from 'vue';
import { routeComponent } from '@/shared/layout/route-fallback';

/**
 * Public API of the rates module. Reference data lives in `@/modules/currencies`
 * — both this module and the profile's editor need it, and neither should have
 * to import the other to get it.
 */
export { useRates } from './application/use-rates';
export { rateNotes, type RateGroup } from './application/rate-notes';
export { oldestRate, conversionRates, type RateDay } from './application/oldest-rate';
export { useRateSuggestion, type RateSuggestion } from './application/use-rate-suggestion';
export { useRateHistory, rateHistoryKey } from './application/use-rate-history';
export { useManualRate } from './application/use-manual-rate';
export { useRefreshRates } from './application/use-refresh-rates';
export {
  createConvertToDisplay,
  useConvertToDisplay,
  type ConversionError,
  type ConvertToDisplay,
} from './application/convert-to-display';
export {
  createDisplayCurrency,
  resetDisplayCurrency,
  useDisplayCurrency,
  type DisplayCurrency,
} from './application/use-display-currency';
export { useNewRecordCurrency } from './application/use-new-record-currency';
export const DisplayCurrencyMenu = defineAsyncComponent(
  () => import('./ui/DisplayCurrencyMenu.vue'),
);
export { default as CurrencySwitch } from './ui/CurrencySwitch.vue';
export { default as RateNote } from './ui/RateNote.vue';
export { default as DisplayEquivalent } from './ui/DisplayEquivalent.vue';
export { default as MoneyText } from './ui/MoneyText.vue';
/** Routed screen, async: the shell imports this barrel statically for `CurrencySwitch` and `MoneyText`. */
export const RatesPage = routeComponent(() => import('./ui/RatesPage.vue'));
export { default as ManualRateSheet } from './ui/ManualRateSheet.vue';

export { ratesKey } from './application/use-rates';
export { savedRateHistory } from './application/saved-rate-history';
