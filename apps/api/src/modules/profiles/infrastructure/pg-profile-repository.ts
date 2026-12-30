import type { Sql } from '../../../shared/db/client.js';
import type {
  Profile,
  ProfilePatch,
  ProfileRepository,
} from '../application/profile-repository.js';
const cols =
  'id, xmin::text as version, display_name, locale, default_currency, reporting_currencies, onboarding_completed_at, avatar_emoji, avatar_color';
type Raw = Omit<Profile, 'onboardingCompletedAt'> & { onboardingCompletedAt: Date | null };
const fromRaw = (row: Raw): Profile => ({
  ...row,
  onboardingCompletedAt: row.onboardingCompletedAt?.toISOString() ?? null,
});

export class PgProfileRepository implements ProfileRepository {
  constructor(private readonly sql: Sql) {}
  async lock(id: string): Promise<Profile | null> {
    const [row] = await this.sql<
      Raw[]
    >`select ${this.sql.unsafe(cols)} from profiles where id = ${id} for update`;
    return row ? fromRaw(row) : null;
  }
  async hasFinancialRecords(userId: string) {
    // Owner-scoped FKs require Accounts for Balance entries and Transfers,
    // Income sources for Inflows and custom categories for Expenses.
    const [row] = await this.sql<{ found: boolean }[]>`
      select exists (select 1 from accounts where user_id = ${userId})
          or exists (select 1 from income_sources where user_id = ${userId})
          or exists (select 1 from expense_categories where user_id = ${userId})
          or exists (select 1 from budgets where user_id = ${userId})
          or exists (select 1 from goals where user_id = ${userId})
          or exists (select 1 from assets where user_id = ${userId})
          or exists (select 1 from rates where user_id = ${userId} and source = 'manual')
          or exists (select 1 from legacy_income where user_id = ${userId})
          or exists (select 1 from snapshots where user_id = ${userId}) as found`;
    return row!.found;
  }
  async findById(id: string): Promise<Profile | null> {
    const [row] = await this.sql<
      Raw[]
    >`select ${this.sql.unsafe(cols)} from profiles where id = ${id}`;
    return row ? fromRaw(row) : null;
  }
  async update(id: string, patch: ProfilePatch): Promise<Profile | null> {
    const data: Record<string, unknown> = {};
    if (patch.displayName !== undefined) data.display_name = patch.displayName;
    if (patch.locale !== undefined) data.locale = patch.locale;
    if (patch.defaultCurrency !== undefined) data.default_currency = patch.defaultCurrency;
    if (patch.reportingCurrencies !== undefined)
      data.reporting_currencies = patch.reportingCurrencies;
    if (patch.onboardingCompletedAt !== undefined)
      data.onboarding_completed_at = patch.onboardingCompletedAt;
    if (patch.avatarEmoji !== undefined) data.avatar_emoji = patch.avatarEmoji;
    if (patch.avatarColor !== undefined) data.avatar_color = patch.avatarColor;
    if (Object.keys(data).length === 0) return this.findById(id);
    const [row] = await this.sql<
      Raw[]
    >`update profiles set ${this.sql(data)} where id = ${id} returning ${this.sql.unsafe(cols)}`;
    return row ? fromRaw(row) : null;
  }
}
