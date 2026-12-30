import { availableParallelism } from 'node:os';
import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    fsModuleCachePath: fileURLToPath(new URL('./node_modules/.vitest-cache', import.meta.url)),
    environment: 'happy-dom',
    // Several runs share one machine. `--maxWorkers` still has the last word.
    maxWorkers: Math.max(1, Math.min(8, availableParallelism() - 1)),
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/shown-amounts.ts'],
  },
});
