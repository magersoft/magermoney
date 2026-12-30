import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    fsModuleCachePath: fileURLToPath(new URL('./node_modules/.vitest-cache', import.meta.url)),
    include: ['test/integration/**/*.test.ts', '../../supabase/test/**/*.test.ts'],
    testTimeout: 20000,
  },
});
