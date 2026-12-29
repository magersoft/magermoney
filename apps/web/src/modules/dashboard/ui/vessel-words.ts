import { useI18n } from 'vue-i18n';
import en from '@/locales/vessel.en.json';
import ru from '@/locales/vessel.ru.json';

const told = new WeakSet<object>();

/**
 * `useI18n` with the words of the vessel. They come with Home and not with the
 * first file: that one has a budget (`entry-budget.ts`), and before Home nobody
 * reads them. Whatever draws a part of the vessel takes its words from here.
 */
export function useVesselWords() {
  const i18n = useI18n({ useScope: 'global' });
  if (!told.has(i18n)) {
    told.add(i18n);
    i18n.mergeLocaleMessage('ru', ru);
    i18n.mergeLocaleMessage('en', en);
  }
  return i18n;
}
