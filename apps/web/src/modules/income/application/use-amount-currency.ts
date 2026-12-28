import { computed, watch, type ComputedRef, type Ref, type ShallowRef } from 'vue';

/** An amount as it was said, before its source turned out to be in another currency. */
export interface FormerAmount {
  amount: string;
  code: string;
}

/** What the amount of the form was said in; a new object for each opening of it. */
export interface AmountSaid {
  /** Empty while nobody knows. */
  code: string;
  former?: FormerAmount;
}

/**
 * An amount belongs to the currency it was said in, and the source may have
 * moved to another one since: on another device, or while the write waited for
 * the network. 100 lari are not 100 euros, so the field is emptied and what it
 * held is told (`former`) until the amount is said again. The same currency
 * once more puts it back.
 *
 * `carries` is for an amount typed before its source was named: by the person,
 * or by a list that came late. It was not said in the first source's money.
 */
export function useAmountCurrency(
  said: ShallowRef<AmountSaid>,
  form: {
    amount: Ref<string>;
    source: Ref<string>;
    code: ComputedRef<string>;
    carries: (sourceChanged: boolean) => boolean;
    /** The currency is another one: what else was worked out in the former has to go. */
    changed: () => void;
  },
): ComputedRef<FormerAmount | undefined> {
  const { amount, source, code } = form;
  watch(
    [said, code, source],
    ([before, now, from], [, , fromBefore]) => {
      if (now === '' || now === before.code) return;
      let { former } = before;
      if (before.code !== '') {
        form.changed();
        if (amount.value !== '' && !form.carries(from !== fromBefore)) {
          former = { amount: amount.value, code: before.code };
          amount.value = '';
        }
      }
      if (former?.code === now && amount.value === '') {
        amount.value = former.amount;
        former = undefined;
      }
      said.value = { code: now, ...(former ? { former } : {}) };
    },
    { immediate: true },
  );
  return computed(() => (amount.value === '' && code.value !== '' ? said.value.former : undefined));
}
