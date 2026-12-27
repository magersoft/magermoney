import { computed, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ExpenseDto, ExpenseInput } from '@magermoney/contracts';
import { Decimal, type ExpensePeriod } from '@magermoney/domain';
import type { AmountLocale } from '@magermoney/ui';
import { useCurrencies } from '@/modules/currencies';
import { todayIso, useNewRecordCurrency } from '@/modules/rates';
import { useDraft, useFormCheck } from '@/shared/forms';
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

  const draft = useDraft({
    name: '',
    amount: '',
    currency: '',
    period: 'monthly' as ExpensePeriod,
    billingDay: null as number | null,
    billingMonth: NO_MONTH,
    category: '',
    isEssential: false,
    activeFrom: todayIso() as string,
    activeTo: '',
  });
  const { form } = draft;
  draft.fillFrom(existing, (e) => ({
    name: e.name,
    amount: e.amount,
    currency: e.currency,
    period: e.period,
    billingDay: e.billingDay,
    billingMonth: e.billingMonth === null ? NO_MONTH : String(e.billingMonth),
    isEssential: e.isEssential,
    activeFrom: e.activeFrom,
    activeTo: e.activeTo ?? '',
  }));
  /* The row knows its category by id; the name comes with a list of its own, which may be late. */
  draft.fillFrom(
    () => {
      const id = existing()?.categoryId;
      return categories.value.find((c) => c.id === id);
    },
    (category) => (form.category === '' ? { category: category.name } : {}),
  );
  const currencyPicked = useNewRecordCurrency(
    () => existing() === undefined,
    (code) => draft.put({ currency: code }),
  );
  function pickCurrency(code: string) {
    form.currency = code;
    currencyPicked();
  }

  const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);
  const amountLocale = computed(() => locale.value as AmountLocale);

  const amountInvalid = ref(false);
  const unfinished = reactive({ from: false, to: false });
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
    activeFrom: () => {
      if (unfinished.from) return t('form.dateUnfinished');
      return form.activeFrom === '' ? t('form.dateRequired') : undefined;
    },
    activeTo: () => {
      if (unfinished.to) return t('form.dateUnfinished');
      return form.activeTo !== '' && form.activeTo < form.activeFrom
        ? t('errors.activePeriodInvalid')
        : undefined;
    },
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
    draft,
    form,
    errors,
    check,
    save,
    pickCurrency,
    scale,
    amountLocale,
    amountInvalid,
    unfinished,
    categories,
    busy: computed(() => creating.value || updating.value),
  };
}

export type ExpenseForm = ReturnType<typeof useExpenseForm>;
