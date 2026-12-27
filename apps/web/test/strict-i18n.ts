import { vi } from 'vitest';

// Keep the app's fallback enabled and fail at the first missing locale in tests.
vi.mock(import('vue-i18n'), async (importOriginal) => {
  const i18n = await importOriginal();
  return {
    ...i18n,
    createI18n: (options: Parameters<typeof i18n.createI18n>[0]) =>
      i18n.createI18n({
        ...options,
        missing(locale, key) {
          throw new Error(`Missing translation ${locale}:${key}`);
        },
      }),
  };
});
