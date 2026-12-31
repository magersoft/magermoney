import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import type { BrowserContext } from '@playwright/test';
import { previewDirectory } from './environment';

const build = join(import.meta.dirname, '../..', previewDirectory());
const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

/** What the page asks for by itself, before any of its code runs. */
export function firstFiles() {
  const page = readFileSync(join(build, 'index.html'), 'utf8');
  return {
    entry: page.match(/src="(\/assets\/[^"]+\.js)"/)![1]!,
    style: page.match(/href="(\/assets\/[^"]+\.css)"/)![1]!,
    /** The page as text: every file it names is in it. */
    first: page,
  };
}

/** An answer that did come, and is no use: refused, cut off, or with nothing in it. */
export type Broken = 'refused' | 'cut' | 'empty';

/**
 * The built PWA from a server that takes a request and may never answer it:
 * the connection stays open, and the browser waits as long as it is asked to.
 * Files carry the validators and the cache rule of the real host, so a reload
 * meets the browser's cache as it would there. The policy lets inline code run
 * by its hash alone: whatever the page carries inside it must not need more.
 *
 * The API answers only the origins it was told of, so its calls go through here.
 */
export async function silentServer(
  api: string,
  hold: (path: string, nth: number) => Promise<void> | Broken | undefined | void,
) {
  const asked = new Map<string, number>();
  let release = 0;
  const page = readFileSync(join(build, 'index.html'), 'utf8');
  const inline = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    ([, code]) => `'sha256-${createHash('sha256').update(code!).digest('base64')}'`,
  );
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://local');
    if (url.pathname.startsWith('/__api/')) {
      if (request.method === 'POST') asked.set(url.pathname, (asked.get(url.pathname) ?? 0) + 1);
      const parts: Buffer[] = [];
      for await (const part of request) parts.push(part as Buffer);
      const answer = await fetch(api + url.pathname.slice('/__api'.length) + url.search, {
        method: request.method,
        headers: Object.fromEntries(
          ['authorization', 'content-type', 'idempotency-key', 'record-version']
            .filter((name) => request.headers[name])
            .map((name) => [name, String(request.headers[name])]),
        ),
        body: parts.length ? Buffer.concat(parts) : undefined,
      });
      // By now the API has done what it was asked for.
      await hold(url.pathname, 0);
      const type = answer.headers.get('content-type');
      response.writeHead(answer.status, type ? { 'content-type': type } : {});
      return void response.end(Buffer.from(await answer.arrayBuffer()));
    }
    const path = normalize(url.pathname);
    const nth = (asked.get(path) ?? 0) + 1;
    asked.set(path, nth);
    const broken = await hold(path, nth);
    if (broken === 'refused') return void response.writeHead(500).end();
    if (broken === 'cut') return void request.socket.destroy();
    const replaced = release > 0;
    const directory = release === 1 ? 'next' : 'next' + release;
    if (replaced && path.startsWith('/assets/') && path.endsWith('.js'))
      return void response.writeHead(404).end();
    const file = extname(path)
      ? join(build, replaced ? path.replace('/' + directory + '/', '/assets/') : path)
      : join(build, 'index.html');
    if (!existsSync(file)) return void response.writeHead(404).end();
    // A new release with a different asset directory. All old script
    // URLs really disappear, including those in the first worker's manifest.
    const raw = readFileSync(file);
    const body =
      replaced && /\.(html|js)$/.test(file)
        ? Buffer.from(
            raw
              .toString()
              .replaceAll(/assets\/([\w.-]+\.js)\b/g, directory + '/$1')
              .replaceAll('"revision":"', '"revision":"' + directory + '-'),
          )
        : raw;
    const etag = `"${createHash('sha1').update(body).digest('hex')}${broken ?? ''}"`;
    const headers = {
      'cache-control': 'public, max-age=0, must-revalidate',
      'content-security-policy': `script-src 'self' ${inline.join(' ')}`,
      'content-type': types[extname(file)] ?? 'application/octet-stream',
      etag,
    };
    if (request.headers['if-none-match'] === etag)
      return void response.writeHead(304, headers).end();
    response.writeHead(200, headers).end(broken === 'empty' ? '' : body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    replaceScripts: () => {
      release++;
    },
    asked: (path: string) => asked.get(path) ?? 0,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

/** The app is built with the address of the API. From the silent server it asks for it there. */
export const throughServer = (context: BrowserContext, api: string) =>
  context.addInitScript((api) => {
    const real = window.fetch.bind(window);
    window.fetch = (input, init) =>
      real(typeof input === 'string' ? input.replace(api, '/__api') : input, init);
  }, api);
