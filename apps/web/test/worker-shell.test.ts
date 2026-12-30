import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { matchPrecache } from 'workbox-precaching';
import { serveShell } from '../sw/shell';

vi.mock('workbox-precaching', () => ({ matchPrecache: vi.fn() }));

const read = vi.mocked(matchPrecache);
const network = vi.fn<typeof fetch>();
const failed = new TypeError('Internal error');
const index = 'https://example.org/index.html';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', network);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.useRealTimers();
});

it('returns a healthy cached response immediately without a network request', async () => {
  const page = new Response('local', {
    headers: {
      'Content-Type': 'text/html',
      'Content-Encoding': 'gzip',
      'Content-Length': '95',
      'Content-Security-Policy': "default-src 'self'",
    },
  });
  read.mockResolvedValue(page);
  const fresh = await serveShell(index, true);
  expect(page.bodyUsed).toBe(true);
  expect(await fresh.text()).toBe('local');
  expect(fresh.headers.get('content-type')).toBe('text/html');
  expect(fresh.headers.get('content-security-policy')).toBe("default-src 'self'");
  expect(fresh.headers.has('content-encoding')).toBe(false);
  expect(fresh.headers.has('content-length')).toBe(false);
  expect(read).toHaveBeenCalledOnce();
  expect(network).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['index.html', 'assets/entry.js', 'assets/main.css'])(
  'reopens the cache for %s before asking the network',
  async (path) => {
    const url = new URL(path, index).href;
    read.mockRejectedValueOnce(failed).mockResolvedValueOnce(new Response('local'));
    const reply = serveShell(url, path === 'index.html');
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(250);
    expect(await (await reply).text()).toBe('local');
    expect(read.mock.calls).toEqual([[url], [url]]);
    expect(network).not.toHaveBeenCalled();
  },
);

it('bounds stalled reads, then uses the public file without writing a replacement', async () => {
  read.mockImplementation(() => new Promise(() => {}));
  network.mockResolvedValue(new Response('online'));
  const reply = serveShell(index, true);
  await vi.advanceTimersByTimeAsync(4000);
  expect(await (await reply).text()).toBe('online');
  expect(read).toHaveBeenCalledTimes(2);
  expect(network).toHaveBeenCalledOnce();
  expect(network).toHaveBeenCalledWith(index, expect.anything());
});

it.each(['error', 'missing', 'refused'])('keeps a local way back after %s', async (failure) => {
  if (failure === 'error') read.mockRejectedValue(failed);
  else read.mockResolvedValue(undefined);
  if (failure === 'refused') network.mockResolvedValue(new Response('untrusted', { status: 502 }));
  else network.mockRejectedValue(failed);
  const reply = serveShell(index, true);
  await vi.advanceTimersByTimeAsync(4000);
  const page = await reply;
  expect(read).toHaveBeenCalledTimes(2);
  expect(network).toHaveBeenCalledOnce();
  expect(page.status).toBe(503);
  expect(page.headers.get('cache-control')).toBe('no-store');
  expect(page.headers.get('content-type')).toContain('text/html');
  const html = await page.text();
  expect(html).not.toMatch(/untrusted|Internal error|<script/);
});

it.each([
  ['ru-RU', 'Повторить'],
  ['en-GB', 'Retry'],
])('offers the same URL again in %s without copying it into the page', async (language, label) => {
  vi.stubGlobal('navigator', { language });
  read.mockRejectedValue(failed);
  network.mockRejectedValue(failed);
  const reply = serveShell(index, true);
  await vi.advanceTimersByTimeAsync(250);
  const page = new DOMParser().parseFromString(await (await reply).text(), 'text/html');
  const retry = page.querySelector('a');
  expect(retry?.textContent).toBe(label);
  expect(retry?.getAttribute('href')).toBe('');
});

it('never gives a script the recovery page', async () => {
  read.mockRejectedValue(failed);
  network.mockRejectedValue(failed);
  const reply = serveShell('https://example.org/assets/entry.js', false);
  await vi.advanceTimersByTimeAsync(4000);
  const asset = await reply;
  expect(asset.ok).toBe(false);
  expect(await asset.text()).toBe('');
});

it('retries a broken cache body and catches a broken network body before sending a page', async () => {
  const broken = () => {
    const response = new Response('interrupted');
    vi.spyOn(response, 'arrayBuffer').mockRejectedValue(failed);
    return response;
  };
  read.mockImplementation(async () => broken());
  network.mockResolvedValue(broken());
  const reply = serveShell(index, true);
  await vi.advanceTimersByTimeAsync(250);
  expect((await reply).status).toBe(503);
  expect(read).toHaveBeenCalledTimes(2);
  expect(network).toHaveBeenCalledOnce();
});

const stalled = () => new Promise<Response>(() => {});
const slow = (ms: number) =>
  new Promise<Response>((resolve) => setTimeout(() => resolve(new Response('local')), ms));

for (const path of ['index.html', 'assets/entry.js', 'assets/main.css']) {
  it.each([2000, 4000])(
    'keeps the first read of ' + path + ' alive for %i ms offline',
    async (ms) => {
      read.mockImplementationOnce(() => slow(ms)).mockImplementation(stalled);
      network.mockRejectedValue(failed);
      const received = vi.fn();
      void serveShell(new URL(path, index).href, path === 'index.html').then(received);
      await vi.advanceTimersByTimeAsync(ms);
      expect(received).toHaveBeenCalledOnce();
      expect(await received.mock.calls[0]![0].text()).toBe('local');
      expect(read).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(9000);
      expect(network).toHaveBeenCalledTimes(ms === 2000 ? 0 : 1);
    },
  );
}

it('accepts a slow second read after the first read and network have failed', async () => {
  read.mockRejectedValueOnce(failed).mockImplementation(() => slow(4000));
  network.mockRejectedValue(failed);
  const reply = serveShell(index, true);
  await vi.advanceTimersByTimeAsync(4100);
  expect(await (await reply).text()).toBe('local');
});

it('stops a silent network five seconds after the request starts', async () => {
  read.mockRejectedValue(failed);
  const aborted = vi.fn();
  network.mockImplementation(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted();
          reject(failed);
        });
      }),
  );
  const received = vi.fn();
  void serveShell(index, true).then(received);
  await vi.advanceTimersByTimeAsync(50);
  expect(network).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(4999);
  expect(aborted).not.toHaveBeenCalled();
  expect(received).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(aborted).toHaveBeenCalledOnce();
  expect(received).toHaveBeenCalledOnce();
  expect(received.mock.calls[0]![0].status).toBe(503);
});

it('offers a retry at nine seconds when neither cache read settles offline', async () => {
  read.mockImplementation(stalled);
  network.mockRejectedValue(failed);
  const received = vi.fn();
  void serveShell(index, true).then(received);
  await vi.advanceTimersByTimeAsync(8999);
  expect(received).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(received).toHaveBeenCalledOnce();
  const response: Response = received.mock.calls[0]![0];
  expect(response.status).toBe(503);
  expect(await response.text()).toMatch(/Повторить|Retry/);
});

it.each([
  ['js', 'text/html; charset=utf-8'],
  ['js', 'text/css'],
  ['js', 'application/json'],
  ['js', 'text/javascript-other'],
  ['css', 'text/html'],
  ['css', 'text/javascript'],
  ['css', 'text/plain'],
  ['css', ''],
])('keeps waiting for slow %s when the network returns %s with 200', async (ext, type) => {
  read.mockImplementation(() => slow(3200));
  const wrong = new Response('wrong', { headers: { 'Content-Type': type } });
  network.mockResolvedValue(wrong);
  const request = new Request(new URL('assets/main.' + ext, index));
  const reply = serveShell(request, false);
  await vi.advanceTimersByTimeAsync(3200);
  expect(await (await reply).text()).toBe('local');
  expect(network).toHaveBeenCalledWith(request, expect.objectContaining({ cache: 'no-store' }));
  expect(wrong.bodyUsed).toBe(false);
  expect(vi.getTimerCount()).toBe(1); // The second cache read alone is still pending.
});

it.each([
  ['js', 'text/javascript'],
  ['js', 'Application/JavaScript; charset=utf-8'],
  ['mjs', 'application/ecmascript'],
  ['css', 'text/css; charset=UTF-8'],
  ['woff2', 'font/woff2'],
])('uses a matching network response for %s (%s)', async (ext, type) => {
  read.mockResolvedValue(undefined);
  network.mockResolvedValue(new Response('online', { headers: { 'Content-Type': type } }));
  const reply = serveShell(new URL('assets/main.' + ext, index).href, false);
  await vi.advanceTimersByTimeAsync(100);
  expect(await (await reply).text()).toBe('online');
});
