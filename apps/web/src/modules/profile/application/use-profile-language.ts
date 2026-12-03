import { watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useProfile } from './use-profile';

/**
 * The interface speaks the language the person picked in their profile, on
 * every screen — not only once they have opened Settings.
 *
 * Asked for by the account's own root, which outlives every screen and is built
 * again for the next account (ADR 0017), so each account's app follows its own
 * profile. Immediate, because on a cold start the profile is already in the
 * restored cache when that root is set up: the language is in place before the
 * first frame, and a cached English profile never shows Russian first. A
 * profile that has not arrived yet changes nothing; the language the device
 * started with stands until it does.
 */
export function useProfileLanguage(): void {
  const { profile } = useProfile();
  const { locale } = useI18n({ useScope: 'global' });
  watch(
    () => profile.value?.locale,
    (next) => {
      if (next && next !== locale.value) locale.value = next;
    },
    { immediate: true },
  );
}
