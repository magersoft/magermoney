import { watchEffect } from 'vue';
import { createI18n } from 'vue-i18n';
import en from '@/locales/en.json';
import ru from '@/locales/ru.json';

/**
 * Russian counts in three forms — 1 день, 2 дня, 5 дней — and the teens are all
 * "many" (11 дней, not 11 день). A message with three forms is written
 * `one | few | many`; anything else keeps vue-i18n's two-form default.
 */
export function ruPlural(choice: number, choicesLength: number): number {
  const n = Math.abs(choice);
  if (choicesLength !== 3) return n === 1 ? 0 : 1;
  const teen = n % 100 >= 11 && n % 100 <= 14;
  if (!teen && n % 10 === 1) return 0;
  if (!teen && n % 10 >= 2 && n % 10 <= 4) return 1;
  return 2;
}

const messages = { ru, en };
type Locale = keyof typeof messages;

/**
 * Where the device keeps the interface language between page loads. Stored on
 * the device: the name must not change.
 */
export const LOCALE_STORAGE_KEY = 'locale';

/**
 * The language the device last showed, if it is one the app is translated
 * into. A page load starts in it — the sign-in screen, and a cold start before
 * the profile is known — so a person who reads English does not get Russian
 * until the network answers (decided by the owner on 2026-12-03, TASK-094).
 * The profile still decides once it is known (`useProfileLanguage`). Not
 * forgotten at sign-out: the language is not a secret of the account, and the
 * person at the sign-in screen most likely still reads it.
 */
function rememberedLocale(): Locale | null {
  try {
    const kept = localStorage.getItem(LOCALE_STORAGE_KEY);
    return kept !== null && Object.hasOwn(messages, kept) ? (kept as Locale) : null;
  } catch {
    // Storage refused (a locked-down browser): nothing is remembered.
    return null;
  }
}

function rememberLocale(locale: string): void {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // The language still holds for this session.
  }
}

/**
 * Russian is the interface language unless the device remembers another;
 * English is the fallback for missing keys.
 */
export const i18n = createI18n({
  legacy: false,
  locale: rememberedLocale() ?? 'ru',
  fallbackLocale: 'en',
  pluralRules: { ru: ruPlural },
  messages,
});

/**
 * The page names its language in `<html lang>`, and a screen reader picks its
 * voice by it: English read in a Russian voice is noise (WCAG 3.1.1).
 *
 * Bound here, to the one instance the app installs, so it is right before the
 * first screen renders and moves in the same flush as the text whenever the
 * language changes. Whoever changes the language writes the locale and nothing
 * else; this is the only writer of `lang`, and the only place the device's copy
 * is kept, so a language picked anywhere is the one the next load starts in.
 * `index.html` carries Russian for the moment before this script runs; a device
 * that remembers English moves `lang` here, before anything is on the page.
 */
watchEffect(() => {
  const locale = i18n.global.locale.value;
  document.documentElement.lang = locale;
  rememberLocale(locale);
});
