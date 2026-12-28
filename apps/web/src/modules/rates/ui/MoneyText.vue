<script setup lang="ts">
/**
 * The amount lockup (docs/design/direction.md): the converted amount in tabular
 * figures with its currency code beside it in mono small-caps. One component, so
 * every amount in the app is the same object at every size.
 *
 * A changing amount cross-fades and slides 4px. It never counts up: the number
 * is the point, and counting makes it slower to read.
 *
 * Hiding is not a change of the amount, so it does not fade: the whole lockup is
 * replaced, and an old amount still fading out goes with it.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatDay } from '@/shared/dates/format';
import { Money, type Currency } from '@magermoney/domain';
import { toCurrency, useCurrencies } from '@/modules/currencies';
import { AmountLockup, amountsHidden, hiddenAmountLabel } from '@magermoney/ui';
import { formatOwnMoney, type MoneyLocale } from '@/shared/money/format';
import { useConvertToDisplay } from '../application/convert-to-display';

const props = defineProps<{
  /** A decimal string. Never a number: amounts are exact end to end (ADR 0001). */
  amount: string;
  currency: string;
  wrap?: boolean;
}>();

const { t, locale } = useI18n();
const currencies = useCurrencies();
const { convertToDisplay, current, date } = useConvertToDisplay();

const fallbackCurrency = (code: string): Currency => ({ code, kind: 'fiat', scale: 2 });

const known = computed(() => {
  const dto = currencies.value.find((c) => c.code === props.currency);
  return dto ? toCurrency(dto) : fallbackCurrency(props.currency);
});

const converted = computed(() => convertToDisplay(Money.of(props.amount, known.value)));

const shown = computed(() =>
  converted.value.match(
    (money) => ({
      text: formatOwnMoney(money, locale.value as MoneyLocale),
      title: undefined as string | undefined,
    }),
    () => ({
      text: '—',
      title: t('money.noRate', {
        code: current.value,
        date: formatDay(date.value, locale.value as MoneyLocale),
      }),
    }),
  ),
);
</script>

<template>
  <span v-if="amountsHidden()" class="money inline-flex items-baseline gap-1.5">
    <span data-amount aria-hidden="true" class="text-[inherit] font-semibold leading-[1.1]">{{
      shown.text
    }}</span>
    <span class="sr-only">{{ hiddenAmountLabel() }}, {{ current }}</span>
  </span>
  <AmountLockup
    v-else-if="props.wrap && converted.isOk()"
    wrap
    show-code
    class="money"
    :amount="converted.value.toString()"
    :code="current"
    :scale="converted.value.currency.scale"
    :locale="locale as MoneyLocale"
  />
  <span v-else class="money inline-flex items-baseline gap-1.5">
    <Transition mode="out-in" name="money">
      <span
        :key="shown.text"
        data-amount
        :title="shown.title"
        class="text-[inherit] font-semibold leading-[1.1]"
        >{{ shown.text }}</span
      >
    </Transition>
    <span
      v-if="!shown.text.includes(current)"
      class="font-mono text-[max(0.6em,0.6875rem)] uppercase tracking-[0.08em] text-muted-foreground"
    >
      {{ current }}
    </span>
  </span>
</template>

<style scoped>
/* Enter rises 4px and fades; the leave only fades, and faster, so nothing waits. */
.money-enter-active {
  transition:
    opacity 200ms linear,
    transform 200ms cubic-bezier(0.25, 1, 0.5, 1);
}

.money-leave-active {
  transition: opacity 120ms linear;
}

.money-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.money-leave-to {
  opacity: 0;
}
</style>
