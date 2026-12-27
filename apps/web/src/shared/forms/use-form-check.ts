import { computed, reactive, ref } from 'vue';

/** What is wrong with a field now, in the person's language, or nothing. */
export type Problem = () => string | undefined;

/**
 * The one rule for when a form speaks up (Q-6). A field cannot be wrong before
 * it is due, so nothing is marked until the person asks to save; that press
 * marks everything wrong at once, and from then on each field is let off the
 * moment it is put right.
 *
 *   const { errors, check } = useFormCheck({
 *     name: () => (form.name.trim() === '' ? t('…nameRequired') : undefined),
 *   });
 *
 * `errors.name` goes to the field; `check()` opens the save. It only gathers
 * what the form already refuses: the rules themselves stay with the form and
 * the domain.
 *
 * What is typed and is not an amount or a rate is not waited for — `MoneyRow`
 * and `PercentRow` say it at once — but it has to be named here as well, or the
 * last good value is saved in its place.
 */
export function useFormCheck<Field extends string>(problems: Record<Field, Problem>) {
  const asked = ref(false);
  const fields = Object.keys(problems) as Field[];
  const errors = reactive(
    Object.fromEntries(
      fields.map((field) => [field, computed(() => (asked.value ? problems[field]() : undefined))]),
    ),
  ) as unknown as Readonly<Record<Field, string | undefined>>;

  function check(): boolean {
    asked.value = true;
    return fields.every((field) => problems[field]() === undefined);
  }

  /** The form begins again: a sheet that is kept between two records. */
  const forget = () => {
    asked.value = false;
  };

  return { errors, check, forget };
}
