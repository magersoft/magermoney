<script setup lang="ts">
/**
 * The language in one press, for a screen where the person may not read the one
 * it is in. Each is named in itself. Saved to the profile like the row in
 * Settings, and shown at once.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { SegmentedControl, untilNextSheet, useToast } from '@magermoney/ui';
import { errorKeyFor } from '@/shared/api/error-messages';
import { LOCALES, type Locale } from '../domain/profile';
import { useProfile } from '../application/use-profile';

const { t, locale } = useI18n({ useScope: 'global' });
const { toast } = useToast();
const { profile, update } = useProfile();
const options = computed(() =>
  LOCALES.map((l) => ({ value: l, lang: l, label: t(`settings.language.${l}`) })),
);

async function choose(next: string): Promise<void> {
  locale.value = next as Locale;
  if (next === profile.value?.locale) return;
  try {
    if ((await update({ locale: next as Locale })) === 'parked')
      untilNextSheet(toast(() => t('offline.saved')));
  } catch (e) {
    toast.error(() => t(errorKeyFor(e, 'settings.saveFailed')));
  }
}
</script>

<template>
  <!-- Each side as wide as its word, and the larger the text the less room beside it: both still fit a small phone at twice the size. -->
  <SegmentedControl
    :model-value="locale"
    :options="options"
    :aria-label="t('settings.language.label')"
    class="max-w-full [&>button]:min-h-11 [&>button]:flex-auto [&>button]:px-[clamp(5px,calc(24px-0.8rem),11px)]"
    data-testid="language-switch"
    @update:model-value="choose"
  />
</template>
