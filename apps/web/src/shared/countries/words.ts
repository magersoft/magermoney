import en from '@/locales/country.en.json';
import ru from '@/locales/country.ru.json';
import { lateWords } from '@/shared/words/late-words';

/** `useI18n` with the names of the countries. */
export const useCountryWords = lateWords({ ru, en });
