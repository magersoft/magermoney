import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import Icons from 'unplugin-icons/vite';

export default defineConfig(({ command }) => {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA?.trim();
  const deployment =
    process.env.REQUIRE_COMMIT_SHA === '1' || process.env.VERCEL_ENV === 'production';
  if (command === 'build' && deployment && !sha) {
    throw new Error(
      'Missing VERCEL_GIT_COMMIT_SHA. Enable system environment variables and deploy from Git.',
    );
  }

  return {
    plugins: [
      vue(),
      tailwindcss(),
      Icons({ compiler: 'vue3' }),
      VitePWA({
        // Never skip waiting. Even a tab running the old auto-reload code
        // keeps its worker until the last controlled window closes (ADR 0021).
        registerType: 'prompt',
        manifest: {
          name: 'Magermoney',
          short_name: 'Magermoney',
          lang: 'ru',
          start_url: '/',
          display: 'standalone',
          background_color: '#101418',
          theme_color: '#101418',
          icons: [
            { src: '/icons/192.png', sizes: '192x192', type: 'image/png' },
            { src: '/icons/512.png', sizes: '512x512', type: 'image/png' },
            {
              src: '/icons/maskable.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        // Without this the manifest and the worker only exist in a build, so a
        // PWA problem is only ever found after `vite build`.
        devOptions: { enabled: true, type: 'module', suppressWarnings: true },
        workbox: {
          // The two scripts the interface is written in, so text looks the same offline;
          // the rarer subsets are fetched if a name ever needs them.
          globPatterns: [
            '**/*.{js,css,html}',
            '**/golos-text-{cyrillic,latin}-wght-*.woff2',
            '**/ibm-plex-mono-*.woff2',
          ],
          // Include the first visit among the clients an update waits for.
          clientsClaim: true,
          navigateFallback: '/index.html',
          // Only the precached shell. Private API reads require this worker's
          // acknowledgement before leaving a controlled page (ADR 0028).
          importScripts: ['/shell-only.js'],
        },
      }),
    ],
    define: { __APP_VERSION__: JSON.stringify(sha || 'local') },
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { port: 5173 },
  };
});
