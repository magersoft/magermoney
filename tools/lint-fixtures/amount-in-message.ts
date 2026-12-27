/* An amount put into a message, a toast for one, as it came from the API. */
export const saved = (
  t: (key: string, params: Record<string, string>) => string,
  entry: { amount: string },
) => t('accounts.saved', { amount: entry.amount });
