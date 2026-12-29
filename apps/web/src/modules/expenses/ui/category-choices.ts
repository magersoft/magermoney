import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ExpenseCategoryDto } from '@magermoney/contracts';
import { fixedRank } from '../application/expense-groups';

export function namedCategory(categories: ExpenseCategoryDto[], name: string) {
  const key = name.trim().toLowerCase();
  return categories.find((c) => c.name.toLowerCase() === key);
}

/** Keep the person's positions, including those of empty categories. The
 * caller supplies the order of the rest (by cost on the Plan). */
export function useCategoryChoices(categories: () => ExpenseCategoryDto[]) {
  const { t, availableLocales } = useI18n();
  const ordered = computed(() => [...categories()].sort((a, b) => fixedRank(a) - fixedRank(b)));
  // The language of a saved name need not be the language of this device.
  function preset(key: string, icon: string) {
    const path = 'expenses.categories.' + key;
    const name = t(path);
    const names = [name, ...availableLocales.map((locale) => t(path, {}, { locale }))];
    if (key === 'other') names.push('Остальное');
    const saved = names.map((n) => namedCategory(ordered.value, n)).find((c) => c);
    return { key, icon, name: saved?.name ?? name, id: saved?.id };
  }
  const presets = computed(() => [
    preset('essential', '🏠'),
    preset('subs', '🔁'),
    preset('other', '🌿'),
  ]);
  const suggestions = computed(() => presets.value.filter((s) => !s.id));
  const options = computed(() => {
    const missing = suggestions.value.map((s) => ({ value: s.key, label: s.name }));
    return [
      ...missing.filter((s) => s.value === 'essential'),
      ...ordered.value.map((c) => ({ value: c.id, label: c.name })),
      ...missing.filter((s) => s.value !== 'essential'),
    ];
  });
  return { ordered, presets, suggestions, options };
}
