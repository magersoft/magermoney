/**
 * The hue of each kind of account, and the whole of what colour means in a list
 * of accounts: the kind, for every account, painted or not. The colour an owner
 * picked belongs to the account's card and its own screen, where one account
 * stands alone and there is nothing to compare it with.
 *
 * The hues keep clear of loss, gain and the accent, which already mean
 * something, and of each other (`test/account-kind-mark.test.ts`). How light
 * and how strong they are is the theme's to say (`--mm-kind-*`).
 */
export const ACCOUNT_KIND_HUES = {
  bank_account: 225,
  card: 295,
  deposit: 90,
  broker: 340,
  crypto_wallet: 50,
  cash: 145,
} as const;

export type AccountKindName = keyof typeof ACCOUNT_KIND_HUES;
