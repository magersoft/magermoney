import { computed, type ComputedRef } from 'vue';
import { useMediaQuery } from '@vueuse/core';
import { useTheme } from './use-theme';

/** Whether the app is dark right now, whoever decided it: for what CSS cannot reach, like a canvas. */
export function useDark(): ComputedRef<boolean> {
  const { theme } = useTheme();
  const system = useMediaQuery('(prefers-color-scheme: dark)');
  return computed(() => theme.value === 'dark' || (theme.value === 'system' && system.value));
}
