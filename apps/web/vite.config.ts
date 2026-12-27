import { fileURLToPath, URL } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import Icons from 'unplugin-icons/vite';

/** Workbox serialises `urlPattern` functions, so the matcher must be a literal RegExp. */
function originPattern(origin: string): RegExp {
  return new RegExp(`^${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`);
}

export default defineConfig(({ command, mode }) => {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA?.trim();
  const deployment =
    process.env.REQUIRE_COMMIT_SHA === '1' || process.env.VERCEL_ENV === 'production';
  if (command === 'build' && deployment && !sha) {
    throw new Error(
      'Missing VERCEL_GIT_COMMIT_SHA. Enable system environment variables and deploy from Git.',
    );
  }

  // `import.meta.env` does not exist while the config is being evaluated, so the
  // API origin the service worker caches comes from the env files directly.
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const apiOrigin = env.VITE_API_URL ? new URL(env.VITE_API_URL).origin : undefined;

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
          // No API origin configured means no rule at all, rather than a rule
          // that matches nothing.
          ...(apiOrigin === undefined
            ? {}
            : {
                runtimeCaching: [
                  {
                    urlPattern: originPattern(apiOrigin),
                    handler: 'NetworkFirst' as const,
                    options: { cacheName: 'api', networkTimeoutSeconds: 4 },
                  },
                ],
              }),
        },
      }),
    ],
    define: { __APP_VERSION__: JSON.stringify(sha || 'local') },
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { port: 5173 },
  };
});
