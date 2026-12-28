import type { CurrencyDto, CurrencyUsage } from '@magermoney/contracts';

export interface UserCurrencyRepository {
  /** The catalogue rows for what this person has connected, ordered as a list is read. */
  listConnected(userId: string): Promise<CurrencyDto[]>;
  /** The catalogue row for one code, or null when the catalogue has no such currency. */
  catalogueEntry(code: string): Promise<CurrencyDto | null>;
  /** Adds the currency. Idempotent: connecting twice is not an error, it is a no-op. */
  connect(userId: string, code: string): Promise<void>;
  disconnect(userId: string, code: string): Promise<void>;
  /**
   * Keeps the currency on the list until the transaction ends. False when it is
   * not there. Many writes may hold one currency at a time; only a removal waits.
   */
  hold(userId: string, code: string): Promise<boolean>;
  /**
   * Takes the whole list until the transaction ends: waits for the writes that
   * hold a currency of it, and for another removal. What is read after it is
   * what they left.
   */
  lockList(userId: string): Promise<void>;
  /**
   * Where this person's records still hold this currency. Counted rather than
   * flagged so the refusal can say what to deal with first.
   */
  usage(userId: string, code: string): Promise<CurrencyUsage>;
}
