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

// Workbox resolves the revision and opens the named cache afresh on each
// matchPrecache call. Cache reads cannot be aborted, but a late read has no
// side effects. Leave time for the server within the startup limit (ADR 0029).
async function read(file: string | Request) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      matchPrecache(file).then((response) => response && complete(response)),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 1500);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export async function serveShell(file: string | Request, navigation: boolean): Promise<Response> {
  const first = await read(file);
  if (first) return first;
  await new Promise((resolve) => setTimeout(resolve, 50));
  const second = await read(file);
  if (second) return second;
  try {
    const response = await fetch(file, { signal: AbortSignal.timeout(5000) });
    if (response.ok) return await complete(response);
  } catch {
    // The browser must still have a page to show with the server gone.
  }
  return navigation ? retryPage() : new Response(null, { status: 503 });
}
