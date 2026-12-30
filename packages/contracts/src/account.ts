import { z } from '@hono/zod-openapi';
import { ACCOUNT_COLORWAYS, ACCOUNT_KINDS, CARD_TYPES, holdsCardNumber } from '@magermoney/domain';
import { CurrencyCodeSchema, DecimalString, IsoDateSchema } from './common.js';
import { EntryRefSchema, StatedBalanceSchema } from './spend.js';
import { versionedWithAmount } from './edit.js';

export const AccountKindSchema = z.enum(ACCOUNT_KINDS);
export const CardTypeSchema = z.enum(CARD_TYPES);
export const AccountColorwaySchema = z.enum(ACCOUNT_COLORWAYS);
export const IdParamSchema = z.object({ id: z.uuid() });

export const AccountDtoSchema = z
  .object({
    id: z.uuid(),
    ...versionedWithAmount,
    name: z.string(),
    bank: z.string(),
    country: z.string(),
    currency: CurrencyCodeSchema,
    kind: AccountKindSchema,
    cardType: CardTypeSchema.nullable(),
    isSpending: z.boolean(),
    isPinned: z.boolean(),
    cardLast4: z.string().nullable(),
    cardNetwork: z.string().nullable(),
    cardTier: z.string().nullable(),
    cardExpires: IsoDateSchema.nullable(),
    /** The colour the owner painted the card. Null means the bank's colour. */
    colorway: AccountColorwaySchema.nullable(),
    note: z.string().nullable(),
    sortOrder: z.number().int(),
    archivedAt: z.iso.datetime().nullable(),
    balance: DecimalString.nullable(),
    hasSpends: z.boolean().optional(),
    current: EntryRefSchema.nullable().optional(),
    stated: StatedBalanceSchema.nullable().optional(),
    balanceRecordedAt: z.iso.datetime().nullable(),
    /**
     * When the owner last wrote the balance down, or null if they never have. A
     * Transfer or an Inflow moves the balance and `balanceRecordedAt`, not this.
     * Absent from a list saved on a device before the API sent it.
     */
    balanceDeclaredAt: z.iso.datetime().nullable().optional(),
    /**
     * The first balance the owner wrote down and when they did, whatever moment
     * it is dated: what the Account came with. Null if they never have. Absent
     * from a list saved on a device before the API sent it.
     */
    firstBalance: z
      .object({ amount: DecimalString, createdAt: z.iso.datetime() })
      .nullable()
      .optional(),
    /** The link managed by older clients. See ADR 0035. */
    goalId: z.uuid().nullable(),
    goalIds: z.array(z.uuid()).optional(),
  })
  .openapi('Account');
export type AccountDto = z.infer<typeof AccountDtoSchema>;

const CARD_FIELDS = ['cardType', 'cardLast4', 'cardNetwork', 'cardTier', 'cardExpires'] as const;
const cardFieldsOnlyOnCards = (
  v: { kind?: string | undefined } & Partial<Record<(typeof CARD_FIELDS)[number], unknown>>,
) => v.kind === 'card' || CARD_FIELDS.every((f) => v[f] === undefined || v[f] === null);
const CARD_MESSAGE = { message: 'card fields require kind=card', path: ['kind'] };

/** The most a card's network or tier may be; its form stops at the same length. */
export const CARD_TEXT_MAX = 40;
/** The code a whole card number is refused with, so its field can say why. */
export const FULL_CARD_NUMBER = 'full_card_number';
const cardText = z
  .string()
  .trim()
  .max(CARD_TEXT_MAX)
  .refine((v) => !holdsCardNumber(v), { message: FULL_CARD_NUMBER })
  .nullable()
  .optional();

const accountFields = {
  name: z.string().trim().min(1).max(80),
  bank: z.string().trim().min(1).max(80),
  country: z.string().regex(/^[A-Z]{2}$/),
  currency: CurrencyCodeSchema,
  kind: AccountKindSchema,
  cardType: CardTypeSchema.nullable().optional(),
  isSpending: z.boolean(),
  isPinned: z.boolean(),
  cardLast4: z
    .string()
    .regex(/^\d{4}$/)
    .nullable()
    .optional(),
  cardNetwork: cardText,
  cardTier: cardText,
  cardExpires: IsoDateSchema.nullable().optional(),
  /*
   * Not under `cardFieldsOnlyOnCards`: every account gets a card on screen, so
   * every account may be painted — a cash account is drawn as a card too.
   */
  colorway: AccountColorwaySchema.nullable().optional(),
  note: z.string().max(4000).nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
};

export const OpeningBalanceSchema = z.object({
  amount: DecimalString,
  recordedAt: z.iso.datetime().optional(),
});

export const CreateAccountInputSchema = z
  .object({
    ...accountFields,
    isSpending: z.boolean().default(false),
    /*
     * Optional rather than defaulted, because nothing creating an account has
     * an opinion about it: the Home screen is chosen with the star on the
     * account's own screen, after it exists.
     */
    isPinned: z.boolean().optional(),
    openingBalance: OpeningBalanceSchema.optional(),
  })
  .refine(cardFieldsOnlyOnCards, CARD_MESSAGE)
  .openapi('CreateAccountInput');
export type CreateAccountInput = z.infer<typeof CreateAccountInputSchema>;

/*
 * `goalId` is on the update only, not on `accountFields`: an Account is linked
 * to a Goal from the Goal's own screen, after both exist. Nothing creating an
 * account has a goal to name yet.
 */
export const UpdateAccountInputSchema = z
  .object({
    ...accountFields,
    /** The link managed by older clients. See ADR 0035. */
    goalId: z.uuid().nullable(),
    goalIds: z.array(z.uuid()).optional(),
  })
  .partial()
  .refine(cardFieldsOnlyOnCards, CARD_MESSAGE)
  .refine((v) => v.goalIds === undefined || v.goalId === undefined)
  .openapi('UpdateAccountInput');
export type UpdateAccountInput = z.infer<typeof UpdateAccountInputSchema>;

export const ReorderAccountsInputSchema = z
  .object({ ids: z.array(z.uuid()).min(1) })
  .openapi('ReorderAccountsInput');
export type ReorderAccountsInput = z.infer<typeof ReorderAccountsInputSchema>;
