/**
 * When the import takes two names to mean the same thing — an income source
 * in the income sheet, in the inflows sheet and in the database, an expense
 * category in the sheet and in the database. Case and runs of whitespace do
 * not count: the database already holds categories to `unique (user_id,
 * lower(name))`, and the owner's sheets spell one source differently from
 * sheet to sheet. Every such comparison goes through this key.
 */
export const nameKey = (name: string): string => name.replace(/\s+/g, ' ').trim().toLowerCase();

/** Names listed in a problem when several rows share one `nameKey`. */
export const sourceNameClash = (names: readonly string[]): string =>
  `Income sources ${names.map((n) => `"${n}"`).join(', ')} differ only in case or spacing; rename or merge them in the app first`;

/**
 * Rows looked up by `nameKey`. The database does not keep income source names
 * unique, so several rows can answer one name; `all` returns every one of them
 * and the caller refuses to pick.
 */
export class ByName<T extends { name: string }> {
  readonly #rows = new Map<string, T[]>();

  constructor(rows: Iterable<T> = []) {
    for (const row of rows) this.add(row);
  }

  add(row: T): void {
    const key = nameKey(row.name);
    this.#rows.set(key, [...(this.#rows.get(key) ?? []), row]);
  }

  all(name: string): readonly T[] {
    return this.#rows.get(nameKey(name)) ?? [];
  }
}
