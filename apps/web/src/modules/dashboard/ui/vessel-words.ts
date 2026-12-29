import en from '@/locales/vessel.en.json';
import ru from '@/locales/vessel.ru.json';
import { lateWords } from '@/shared/words/late-words';

/** `useI18n` with the words of the vessel: whatever draws a part of it takes its words from here. */
export const useVesselWords = lateWords({ ru, en });
