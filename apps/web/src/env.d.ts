/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** Vite injects the deployed commit SHA as the persisted query cache buster. */
declare const __APP_VERSION__: string;
declare const __APP_ENVIRONMENT__: string;

interface Window {
  /** `index.html`: a new page if there is one to come, `false` if not. */
  reloadApp(wanted?: () => boolean): Promise<boolean>;
}

interface ImportMetaEnv {
  readonly VITE_API_URL: string;
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
