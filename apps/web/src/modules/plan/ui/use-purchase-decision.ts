import { computed, type Ref } from 'vue';
import type { AccountDto, CreateSpendInput } from '@magermoney/contracts';
import { Decimal, Money, mayGoNegative } from '@magermoney/domain';
import { useAccountMoney } from '@/modules/accounts';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useRates } from '@/modules/rates';
import { wayOn } from '@/modules/spends';
import { useOnline } from '@/shared/api/online';
import { localDay } from '@/shared/dates/today';
import { formatDayAndMonth, type DateLocale } from '@/shared/dates/format';
import { usePurchaseWords } from './purchase-words';

/** The sheet and a purchase refused over a new balance ask the same question. */
export function usePurchaseDecision({
  account,
  amount,
  code,
  date,
  validAmount,
  answer,
  busy,
  budgetCurrency,
}: {
  account: Readonly<Ref<AccountDto | undefined>>;
  amount: Readonly<Ref<string>>;
  code: Readonly<Ref<string>>;
  date: Readonly<Ref<string>>;
  validAmount: Readonly<Ref<boolean>>;
  answer: Ref<CreateSpendInput['way'] | undefined>;
  busy: Readonly<Ref<boolean>>;
  budgetCurrency?: Readonly<Ref<string | undefined>>;
}) {
  const { t, locale } = usePurchaseWords();
  const registry = useCurrencyRegistry();
  const { money } = useAccountMoney();
  const online = useOnline();
  const formatted = (date: string) => formatDayAndMonth(date, locale.value as DateLocale);
  const rates = useRates(
    () => date.value,
    computed(
      () =>
        !!date.value &&
        !!code.value &&
        [account.value?.currency, budgetCurrency?.value].some((c) => !!c && c !== code.value),
    ),
  );
  const priceIn = (currency: string | undefined) => {
    if (!currency || !validAmount.value) return null;
    if (code.value === currency) return amount.value;
    const cur = registry.value.get(code.value);
    if (cur.isErr()) return null;
    return (
      rates.table.value
        ?.convert(Money.of(amount.value, cur.value), currency)
        .map((n) => n.round().toString())
        .unwrapOr(null) ?? null
    );
  };
  const price = computed(() => priceIn(account.value?.currency));
  const budgetPrice = computed(() => priceIn(budgetCurrency?.value));
  const projected = computed(() =>
    account.value?.balance != null && price.value !== null
      ? new Decimal(account.value.balance).minus(price.value).toFixed()
      : null,
  );
  const when = computed(() => (account.value ? wayOn(date.value, account.value) : undefined));
  const way = computed(() => (when.value === 'ask' ? answer.value : when.value));
  const about = computed(() => !online.value || code.value !== account.value?.currency);
  const question = computed(
    () =>
      when.value === 'ask' &&
      !!account.value?.stated &&
      account.value.balance !== null &&
      validAmount.value,
  );
  const shown = (value: string) => money(value, account.value!.currency);

  const effect = computed(() => {
    const a = account.value;
    if (!a || a.balance === null || !validAmount.value || busy.value || question.value) return '';
    if (when.value === 'counted' && a.stated)
      return t('purchase.same', { date: formatted(localDay(a.stated.at)) });
    if (projected.value === null) return t('purchase.price', { code: a.currency });
    return [
      t(about.value ? 'purchase.approx' : 'purchase.next', { amount: shown(projected.value) }),
      code.value !== a.currency ? t('purchase.exact') : '',
    ]
      .filter(Boolean)
      .join(' ');
  });
  const tooMuch = computed(
    () =>
      account.value &&
      way.value === 'debit' &&
      projected.value !== null &&
      new Decimal(projected.value).lt(0) &&
      !mayGoNegative(account.value),
  );

  const prompt = computed(() => {
    const a = account.value;
    if (!question.value || !a?.stated || a.balance === null) return;
    return {
      ask: t('purchase.ask', {
        balance: shown(a.stated.amount),
        account: a.name,
        amount: money(amount.value, code.value),
      }),
      counted: t('purchase.yes', { amount: shown(a.balance) }),
      debit:
        projected.value === null
          ? t('purchase.unknown')
          : t(about.value ? 'purchase.about' : 'purchase.no', { amount: shown(projected.value) }),
    };
  });
  return { price, budgetPrice, way, shown, formatted, effect, tooMuch, rates, prompt };
}
