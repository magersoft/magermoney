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
  const page = new Response('local');
  read.mockResolvedValue(page);
  expect(await serveShell(index, true)).toBe(page);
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
