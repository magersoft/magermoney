import { matchPrecache } from 'workbox-precaching';

// The document itself may be the lost file. No app script, address, or data
// from the request belongs on this page. The empty link retries the same URL.
function retryPage(): Response {
  const english = navigator.language.startsWith('en');
  const title = english ? 'The app didn’t open' : 'Приложение не открылось';
  const help = english
    ? 'Check your connection and try again. Don’t clear the app’s data. Unsent entries may be only on this device.'
    : 'Проверьте интернет и попробуйте ещё раз. Не очищайте данные приложения. Неотправленные записи могут быть только на этом устройстве.';
  return new Response(
    `<!doctype html>
<html lang="${english ? 'en' : 'ru'}"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
body{max-width:22rem;margin:2.5rem auto;padding:0 1rem;font:1rem/1.5 system-ui,sans-serif;background:#f7f8fc;color:#222231}
h1{font-size:1.25rem;line-height:1.4}
a{display:inline-block;background:#2856ca;color:white;text-decoration:none;padding:.75rem 1rem;border-radius:.75rem;font-weight:500}
@media(prefers-color-scheme:dark){body{background:#1b1b25;color:#f2f2fa}}
</style>
<main><h1>${title}</h1><p>${help}</p><a href="">${english ? 'Retry' : 'Повторить'}</a></main></html>`,
    {
      status: 503,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'",
      },
    },
  );
}

// A stream can still fail after match() succeeds. Read it while we can
// retry. The bytes available to the worker are already decoded.
async function complete(response: Response): Promise<Response> {
  const body = await response.arrayBuffer();
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

// A timeout only starts another path. A slow read can still win afterwards.
async function within(result: Promise<Response>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      result,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

// Workbox opens the named cache afresh each time. A miss must not win
// Promise.any while another path can still return a complete response.
async function read(file: string | Request) {
  const response = await matchPrecache(file);
  if (!response) throw new Error('Missing shell file');
  return complete(response);
}

// A newer release can rewrite a missing asset to index.html with status 200.
// Preloads and explicit fetches may have no destination, so check the path too.
function expectedType(file: string | Request) {
  const destination = typeof file === 'string' ? '' : file.destination;
  const path = new URL(typeof file === 'string' ? file : file.url, self.location.href).pathname;
  if (destination === 'style' || path.endsWith('.css')) return /^text\/css$/;
  if (destination === 'script' || /\.m?js$/.test(path)) {
    // https://mimesniff.spec.whatwg.org/#javascript-mime-type
    return /^(?:(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/;
  }
}

async function load(file: string | Request, network: AbortController) {
  const first = read(file);
  const local = await within(first, 1500);
  if (local) return local;
  await new Promise((resolve) => setTimeout(resolve, 50));
  const cached = Promise.any([first, read(file)]);
  const retried = await within(cached, 1500);
  if (retried) return retried;

  const timer = setTimeout(() => network.abort(), 5000);
  try {
    const expected = expectedType(file);
    // The browser's HTTP cache could otherwise keep the rewrite even if we reject it.
    const online = fetch(file, {
      signal: network.signal,
      cache: expected ? 'no-store' : undefined,
    }).then((response) => {
      const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      if (!response.ok || (expected && !expected.test(type ?? '')))
        throw new Error('Shell request failed');
      return complete(response);
    });
    return await Promise.any([cached, online]);
  } finally {
    clearTimeout(timer);
  }
}

export async function serveShell(file: string | Request, navigation: boolean): Promise<Response> {
  const network = new AbortController();
  // One deadline for both reads and the network. Leave a second for the
  // browser to show the answer within the ten seconds of ADR 0029.
  const response = await within(load(file, network), 9000);
  network.abort();
  if (response) return response;
  return navigation ? retryPage() : new Response(null, { status: 503 });
}
