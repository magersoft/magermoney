import { computed, type ComputedRef } from 'vue';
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
export function useExpenseForm({
  open,
  ...edited
}: {
  id?: ComputedRef<string | null>;
  record?: ComputedRef<ExpenseDto | undefined>;
  /** Of the sheet, when it is one. */
  open?: () => boolean;
} = {}) {
  /** By the address, not by the record: one that was deleted is not a new one. */
  const editingId = () => edited.id?.value ?? null;
  const existing = () => edited.record?.value;
  const { t, locale } = useI18n();
  const currencies = useCurrencies();
  const { categories } = useExpenseCategories();
  const { create, isPending: creating } = useCreateExpense();
  const { update, isPending: updating } = useUpdateExpense();

  const draft = useDraft(
    'expense',
    {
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
    },
    [
      ['amount', 'currency'],
      ['period', 'billingDay', 'billingMonth'],
    ],
    open,
  );
  const { form, invalid } = draft;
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
  draft.follow(() => {
    const id = existing()?.categoryId;
    const found = categories.value.find((c) => c.id === id);
    return found && { category: found.name };
  });
  /*
   * Until that name is here, if it ever is, the category is still the one on the
   * record: nobody touched it, so it is not sent and not asked for.
   */
  const categoryKept = computed(
    () =>
      existing()?.categoryId !== undefined && form.category === '' && !draft.touched('category'),
  );
  useNewRecordCurrency({
    taken: () => editingId() !== null || (form.currency !== '' && draft.touched('currency')),
    put: (code) => draft.put({ currency: code }),
  });

  const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);
  const amountLocale = computed(() => locale.value as AmountLocale);

  const { errors, check } = useFormCheck({
    name: () => (form.name.trim() === '' ? t('expenses.form.nameRequired') : undefined),
    amount: () => {
      if (invalid.amount) return t('money.checkAmount', { scale: scale.value });
      return form.amount !== '' && new Decimal(form.amount).greaterThan(0)
        ? undefined
        : t('expenses.form.amountRequired');
    },
    currency: () => (form.currency === '' ? t('form.currencyRequired') : undefined),
    category: () =>
      form.category.trim() === '' && !categoryKept.value
        ? t('expenses.form.categoryRequired')
        : undefined,
    activeFrom: () => {
      if (invalid.activeFrom) return t('form.dateUnfinished');
      return form.activeFrom === '' ? t('form.dateRequired') : undefined;
    },
    activeTo: () => {
      if (invalid.activeTo) return t('form.dateUnfinished');
      return form.activeTo !== '' && form.activeTo < form.activeFrom
        ? t('errors.activePeriodInvalid')
        : undefined;
    },
  });

  /** By the names of the form's fields: the category is one of them, and two in the request. */
  function answers() {
    const name = form.category.trim();
    const known = categories.value.find((c) => c.name.toLowerCase() === name.toLowerCase());
    return {
      category: known ? { categoryId: known.id } : { categoryName: name },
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

  /** Sends what `check` let through and answers with the record; a refusal is the caller's to show. */
  async function save(): Promise<ExpenseDto | undefined> {
    const id = editingId();
    if (id !== null)
      return draft.sendTouched(answers(), ({ category, ...rest }) =>
        update(id, { ...rest, ...category }),
      );
    const { category, ...rest } = answers();
    const input: ExpenseInput = { ...rest, ...category };
    return draft.send(() => create(input));
  }

  return {
    draft,
    form,
    invalid,
    errors,
    check,
    save,
    scale,
    amountLocale,
    categories,
    categoryKept,
    busy: computed(() => creating.value || updating.value),
  };
}

export type ExpenseForm = ReturnType<typeof useExpenseForm>;
