import { AccountDtoSchema, UpdateAccountInputSchema, type AccountDto } from '@magermoney/contracts';

/** What an account is written from outside its form with: the star, a goal's link, the order. */
const ELSEWHERE = ['isPinned', 'goalId', 'goalIds', 'sortOrder'];
const FORM_FIELDS = Object.keys(UpdateAccountInputSchema.shape).filter(
  (field) => !ELSEWHERE.includes(field),
) as (keyof typeof UpdateAccountInputSchema.shape & keyof AccountDto)[];

/**
 * What a stored edit of an account holds of its form, read field by field: one
 * that cannot be read does not take the rest with it. The form sends what was
 * touched and no more, so an edit is known by any of its fields and never by
 * one that is always there. An earlier release sent them all.
 *
 * Nothing at all: the edit was not made in the form, and has no place there.
 */
export function formEdit(input: unknown): Partial<AccountDto> | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const held = FORM_FIELDS.flatMap((field) => {
    const { success, data } = AccountDtoSchema.shape[field].safeParse(
      (input as Record<string, unknown>)[field],
    );
    return field in input && success ? [[field, data] as const] : [];
  });
  return held.length > 0 ? (Object.fromEntries(held) as Partial<AccountDto>) : undefined;
}
