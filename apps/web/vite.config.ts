import { chunkFiles } from './chunk-files';
import { entryBudget, isBankPalette } from './entry-budget';
import { noSchemaDocs } from './no-schema-docs';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import Icons from 'unplugin-icons/vite';

/**
 * A stylesheet on its way keeps the page blank, the message about a slow start
 * included, and WebKit runs the app meanwhile without drawing it. Marked for print
 * it holds back nothing. `index.html` puts it on the screen once it is here, and
 * the app waits for that before it draws (ADR 0029).
 */
const stylesHoldNothing = (): Plugin => ({
  name: 'styles-hold-nothing',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html) {
      const link = '<link rel="stylesheet"';
      if (!html.includes(link)) throw new Error('No styles in index.html');
      return html.replaceAll(link, `${link} media="print" fetchpriority="high"`);
    },
  },
});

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
    build: {
      rollupOptions: {
        output: {
          // The quick sheets and Home share dozens of tiny helpers. Avoid a
          // separate round trip per helper on slow connections. Keep the PIN and
          // passkey imports independent of that heuristic and of each other.
          experimentalMinChunkSize: 4_000,
          onlyExplicitManualChunks: true,
          manualChunks(id) {
            // Keep both route imports visible to the router. In a stale tab it
            // can recover a missing file after a confirmed leave.
            // Restored purchases need this file only when the journal actually sends one.
            if (id.endsWith('/modules/spends/application/send-spend.ts')) return 'send-spend';
            if (isBankPalette(id)) return 'bank-colours';
            if (id.endsWith('/modules/plan/index.ts')) return 'plan';
            if (id.endsWith('/modules/savings/index.ts')) return 'savings';
            if (id.endsWith('/shared/privacy/use-lock-status.ts')) return 'use-lock-status';
            // Only the lit scenes, both fetched late, read these: small as they are,
            // the heuristic would put them into the entry.
            if (id.endsWith('/shared/scene/colour.ts') || id.endsWith('/shared/scene/spring.ts'))
              return 'scene-parts';
            // On its own, or the heuristic adds to it what every screen needs, and
            // Home cannot open without the file of a picture it can do without.
            if (id.includes('/modules/dashboard/scene/')) return 'vessel-scene';
            if (!id.includes('/modules/device-lock/')) return;
            if (id.endsWith('/passkeys.ts') || id.endsWith('/webauthn.ts')) return 'passkeys';
            if (
              id.endsWith('/index.ts') ||
              id.endsWith('/device-lock.ts') ||
              id.endsWith('/web-crypto.ts')
            )
              return 'device-lock';
          },
        },
      },
    },
    plugins: [
      vue(),
      noSchemaDocs(),
      tailwindcss(),
      Icons({ compiler: 'vue3' }),
      stylesHoldNothing(),
      chunkFiles(),
      entryBudget(deployment || process.env.VERCEL === '1'),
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
        // Our own worker instead of a generated one: it has to be a single file,
        // with nothing left to load before `install` (ADR 0021).
        strategies: 'injectManifest',
        srcDir: 'sw',
        filename: 'sw.ts',
        injectManifest: {
          rollupFormat: 'iife',
          // The two scripts the interface is written in, so text looks the same offline;
          // the rarer subsets are fetched if a name ever needs them.
          globPatterns: ['**/*.{js,css,html}', '**/golos-ui-*.woff2', '**/ibm-plex-mono-*.woff2'],
        },
      }),
    ],
    define: {
      // The app calls `createI18n` with `legacy: false`: without the flag the other API comes along.
      __VUE_I18N_LEGACY_API__: 'false',
      __APP_VERSION__: JSON.stringify(sha || 'local'),
      /** Named in error reports: `production`, `preview`, or `local` outside Vercel. */
      __APP_ENVIRONMENT__: JSON.stringify(process.env.VERCEL_ENV?.trim() || 'local'),
    },
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { port: 5173 },
  };
});
