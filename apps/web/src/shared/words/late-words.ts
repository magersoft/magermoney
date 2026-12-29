import { useI18n } from 'vue-i18n';

type Words = Record<string, unknown>;

/**
 * `useI18n` with words that come with the screens that say them and not with the
 * first file: that one has a budget (`entry-budget.ts`). Whatever says one of
 * them takes `t` from the composable made here, in its setup.
 */
export function lateWords(words: { ru: Words; en: Words }) {
  const told = new WeakSet<object>();
  return () => {
    const i18n = useI18n({ useScope: 'global' });
    if (!told.has(i18n)) {
      told.add(i18n);
      i18n.mergeLocaleMessage('ru', words.ru);
      i18n.mergeLocaleMessage('en', words.en);
    }
    return i18n;
  };
}
