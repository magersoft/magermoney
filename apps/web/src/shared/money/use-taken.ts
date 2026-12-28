import type { Ref } from 'vue';
import { Decimal } from '@magermoney/domain';

/** Whether a field holds this very amount, however it is written. */
export const holds = (field: string, value: string): boolean =>
  field !== '' && value !== '' && new Decimal(field).eq(value);

/**
 * An amount field that can be filled from a suggestion (`SuggestedAmount`). What
 * was taken from one is true only of what it was worked out from: once that has
 * changed, `drop` empties the field. What the person typed is theirs and stays.
 */
export function useTaken(field: Ref<string>) {
  let taken = false;
  return {
    take(value: string): void {
      field.value = value;
      taken = true;
    },
    type(value: string): void {
      field.value = value;
      taken = false;
    },
    drop(): void {
      if (taken) field.value = '';
      taken = false;
    },
    /** The form has been filled anew. */
    fresh(): void {
      taken = false;
    },
  };
}
