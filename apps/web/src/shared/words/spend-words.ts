import en from '@/locales/spends.en.json';
import ru from '@/locales/spends.ru.json';
import { lateWords } from '@/shared/words/late-words';

/** `useI18n` with the words of the Spends: whatever says one of them takes `t` from here. */
export const useSpendWords = lateWords({ ru, en });
