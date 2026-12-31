import en from '@/locales/income-table.en.json';
import ru from '@/locales/income-table.ru.json';
import { lateWords } from '@/shared/words/late-words';

/** `useI18n` with the words of the table behind the income's sum. */
export const useIncomeTableWords = lateWords({ ru, en });
