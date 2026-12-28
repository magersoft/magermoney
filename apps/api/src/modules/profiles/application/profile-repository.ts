import type { AvatarColor } from '@magermoney/domain';

export interface Profile {
  /** Which state of the row this is; the repository says it (ADR 0031). */
  version?: string | undefined;
  id: string;
  displayName: string | null;
  locale: 'ru' | 'en';
  defaultCurrency: string;
  reportingCurrencies: string[];
  onboardingCompletedAt: string | null;
  avatarEmoji: string | null;
  avatarColor: AvatarColor | null;
}
export type ProfilePatch = Partial<Omit<Profile, 'id' | 'version'>>;
export interface ProfileRepository {
  lock(id: string): Promise<Profile | null>;
  hasFinancialRecords(userId: string): Promise<boolean>;
  findById(id: string): Promise<Profile | null>;
  update(id: string, patch: ProfilePatch): Promise<Profile | null>;
}
