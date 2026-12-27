import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ExpenseDto, ExpenseInput } from '@magermoney/contracts';
import { Decimal, type ExpensePeriod } from '@magermoney/domain';
import type { AmountLocale } from '@magermoney/ui';
import { useCurrencies } from '@/modules/currencies';
import { todayIso, useDisplayCurrency } from '@/modules/rates';
import { useFormCheck } from '@/shared/forms';
import { useExpenseCategories } from '../application/use-expense-categories';
import { useCreateExpense, useUpdateExpense } from '../application/use-expense-mutations';

/** «Not set»: a native select has no null. */
export const NO_MONTH = '0';

/**
 * An expense being written: what is typed, what is wrong with it and what is
 * sent. The screen (`ExpenseFormPage`) and the sheet the «+» raises
 * (`ExpenseSheet`) are two places to type the same thing, so they share it.
 *
 * The category is resolved by name: a known name (case-insensitive) sends its
 * id, anything else sends `categoryName` and the API creates it in the same
 * transaction. That is why the field suggests rather than restricts.
 */
export function useExpenseForm(existing: () => ExpenseDto | undefined = () => undefined) {
  const { t, locale } = useI18n();
  const currencies = useCurrencies();
  const { categories } = useExpenseCategories();
  const { create, isPending: creating } = useCreateExpense();
  const { update, isPending: updating } = useUpdateExpense();

  const form = reactive({
    name: '',
    amount: '',
    currency: '',
    period: 'monthly' as ExpensePeriod,
    billingDay: null as number | null,
    billingMonth: NO_MONTH,
    category: '',
    isEssential: false,
    activeFrom: todayIso(),
    activeTo: '',
  });
  /** The field is the person's, or the edited row's, from the first time either sets it. */
  const currencyPicked = ref(false);
  watch(
    [existing, categories],
    ([e, cats]) => {
      if (!e) return;
      currencyPicked.value = true;
      Object.assign(form, {
        name: e.name,
        amount: e.amount,
        currency: e.currency,
        period: e.period,
        billingDay: e.billingDay,
        billingMonth: e.billingMonth === null ? NO_MONTH : String(e.billingMonth),
        category: cats.find((c) => c.id === e.categoryId)?.name ?? form.category,
        isEssential: e.isEssential,
        activeFrom: e.activeFrom,
        activeTo: e.activeTo ?? '',
      });
    },
    { immediate: true },
  );

  /**
   * A new row opens in the currency the screens already report in; if that one is
   * not offered the first of the list does. The currency list and the profile
   * behind the display currency arrive in either order, so the default keeps
   * following them until the field is claimed — by the row being edited or by the
   * person — and never after.
   */
  const { current: displayCurrency } = useDisplayCurrency();
  const defaultCurrency = computed(() => {
    const codes = currencies.value.map((c) => c.code);
    if (codes.length === 0) return '';
    return codes.includes(displayCurrency.value) ? displayCurrency.value : codes[0]!;
  });
  watch(
    defaultCurrency,
    (code) => {
      if (code !== '' && !currencyPicked.value) form.currency = code;
    },
    { immediate: true },
  );
  function pickCurrency(code: string) {
    form.currency = code;
    currencyPicked.value = true;
  }

  const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);
  const amountLocale = computed(() => locale.value as AmountLocale);

  const amountInvalid = ref(false);
  const { errors, check } = useFormCheck({
    name: () => (form.name.trim() === '' ? t('expenses.form.nameRequired') : undefined),
    amount: () => {
      if (amountInvalid.value) return t('money.checkAmount', { scale: scale.value });
      return form.amount !== '' && new Decimal(form.amount).greaterThan(0)
        ? undefined
        : t('expenses.form.amountRequired');
    },
    currency: () => (form.currency === '' ? t('form.currencyRequired') : undefined),
    category: () => (form.category.trim() === '' ? t('expenses.form.categoryRequired') : undefined),
    activeFrom: () => (form.activeFrom === '' ? t('form.dateRequired') : undefined),
    activeTo: () =>
      form.activeTo !== '' && form.activeTo < form.activeFrom
        ? t('errors.activePeriodInvalid')
        : undefined,
  });

  function payload(): ExpenseInput {
    const name = form.category.trim();
    const known = categories.value.find((c) => c.name.toLowerCase() === name.toLowerCase());
    return {
      ...(known ? { categoryId: known.id } : { categoryName: name }),
      name: form.name.trim(),
      amount: form.amount,
      currency: form.currency,
      period: form.period,
      billingDay: form.billingDay,
      billingMonth:
        form.period === 'yearly' && form.billingMonth !== NO_MONTH
          ? Number(form.billingMonth)
          : null,
      isEssential: form.isEssential,
      activeFrom: form.activeFrom,
      activeTo: form.activeTo || null,
    };
  }

  /** Sends what `check` let through; a refusal is the caller's to show. */
  async function save(): Promise<void> {
    const input = payload();
    const edited = existing();
    if (!edited) {
      await create(input);
      return;
    }
    const { amount, ...details } = input;
    await update(edited.id, amount === edited.amount ? details : input);
  }

  return {
    form,
    errors,
    check,
    save,
    pickCurrency,
    scale,
    amountLocale,
    amountInvalid,
    categories,
    busy: computed(() => creating.value || updating.value),
  };
}

export type ExpenseForm = ReturnType<typeof useExpenseForm>;
