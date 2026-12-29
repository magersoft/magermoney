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
  const { t } = useI18n();
  const ordered = computed(() => [...categories()].sort((a, b) => fixedRank(a) - fixedRank(b)));
  const suggestions = computed(() =>
    [
      { key: 'essential', name: t('expenses.categories.essential'), icon: '🏠' },
      { key: 'subs', name: t('expenses.categories.subs'), icon: '🔁' },
      { key: 'other', name: t('expenses.categories.other'), icon: '🌿' },
    ].filter(
      (s) =>
        !namedCategory(ordered.value, s.name) &&
        // The old Russian suggestion may already be a real category. Leave its name alone.
        !(s.key === 'other' && namedCategory(ordered.value, 'Остальное')),
    ),
  );
  const options = computed(() => {
    const presets = suggestions.value.map((s) => ({ value: s.key, label: s.name }));
    return [
      ...presets.filter((s) => s.value === 'essential'),
      ...ordered.value.map((c) => ({ value: c.id, label: c.name })),
      ...presets.filter((s) => s.value !== 'essential'),
    ];
  });
  return { ordered, suggestions, options };
}
