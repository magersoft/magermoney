import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { depsFromEnv } from './bootstrap.js';
import { loadEnv } from './shared/env.js';

const env = loadEnv();
const app = createApp(depsFromEnv(env));

serve({ fetch: app.fetch, port: env.PORT }, (i) =>
  console.log(`api on http://localhost:${i.port}`),
);
