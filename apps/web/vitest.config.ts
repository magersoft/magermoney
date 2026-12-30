import { availableParallelism } from 'node:os';
import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [vue()],
  define: {
    __APP_VERSION__: JSON.stringify('test'),
    __APP_ENVIRONMENT__: JSON.stringify('test'),
  },
  resolve: {
    alias: {
      'virtual:pwa-register': fileURLToPath(new URL('./test/fixtures/pwa.ts', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    fsModuleCachePath: fileURLToPath(new URL('./node_modules/.vitest-cache', import.meta.url)),
    environment: 'happy-dom',
    // Several runs share one machine. `--maxWorkers` still has the last word.
    maxWorkers: Math.max(1, Math.min(8, availableParallelism() - 1)),
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/page-timers.ts', 'test/strict-i18n.ts', 'test/shown-amounts.ts'],
    /**
     * A module's public API pulls its screens in, and a screen may reach the
     * Supabase client, which refuses to be constructed without a URL. These are
     * inert values: no test makes a request.
     */
    env: {
      VITE_API_URL: 'http://localhost:3000',
      VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key',
    },
  },
});
