import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { previewDirectory } from './environment';

/**
 * Opens and sets the device lock of the built PWA through its own module, for
 * the checks that are about what stands behind it. The buttons themselves are
 * pressed in `device-lock-controls.spec.ts`. The page is asked from outside: nothing here
 * is in the build people get.
 */

const build = () => join(import.meta.dirname, '../..', previewDirectory());
const assets = () => join(build(), 'assets');

/** Built files that hold this piece of code, as the page addresses them. */
export function chunksWith(code: string): string[] {
  return readdirSync(assets())
    .filter((name) => name.endsWith('.js'))
    .filter((name) => readFileSync(join(assets(), name), 'utf8').includes(code))
    .map((name) => `/assets/${name}`);
}

type Action =
  | ['enroll', string, string]
  | ['unlock', string]
  | ['disable', string]
  | ['lockNow']
  | ['passkey']
  | ['enrollPasskey', string];

/** `ok`, or the name of the refusal. */
export async function deviceLock(page: Page, ...action: Action): Promise<string> {
  const [url, another] = chunksWith('PBKDF2');
  // A chunk left by an earlier build would start a second app over the one on the page.
  if (!url || another) throw new Error('Expected the PIN module of one clean build');
  return page.evaluate(
    async ({ url, action: [name, ...args] }) => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const root = document.querySelector('#app') as any;
      // The app is mounted only after the session and the cache have been read.
      while (!root.__vue_app__) await new Promise((resolve) => setTimeout(resolve, 20));
      const provided = root.__vue_app__._context.provides;
      const key = Object.getOwnPropertySymbols(provided).find((s) => s.description === 'privacy')!;
      const privacy = provided[key];
      if (name === 'lockNow') return (await privacy.lockNow()) ? 'ok' : 'refused';
      const built: any = await import(url);
      const { createDeviceLock } = [built, ...Object.values<any>(built)].find(
        (part) => part?.createDeviceLock,
      );
      const lock = createDeviceLock(privacy);
      const say = (result: any) =>
        result.isOk() ? 'ok' : typeof result.error === 'string' ? result.error : 'wait';
      if (name === 'passkey') return say(await (await lock.passkeys()).unlock());
      if (name === 'enrollPasskey') {
        const register = await (await lock.passkeys()).prepare(args[0]!);
        if (register.isErr()) return say(register);
        const probe = await register.value();
        return probe.isErr() ? say(probe) : say(await probe.value());
      }
      return say(await lock[name](...args));
      /* eslint-enable @typescript-eslint/no-explicit-any */
    },
    { url, action },
  );
}

const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webmanifest': 'application/manifest+json',
};

/** The built PWA at an address of its own, for a check that takes the server away. */
export async function serveBuild() {
  const server = createServer((request, response) => {
    const path = normalize(new URL(request.url ?? '/', 'http://local').pathname);
    const file = extname(path) ? join(build(), path) : join(build(), 'index.html');
    if (!existsSync(file)) return void response.writeHead(404).end();
    const type = types[extname(file)];
    response.writeHead(200, type ? { 'content-type': type } : {}).end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export const PIN = '135790';

/**
 * Notes, from the first byte on and whatever the frame, anything of the account
 * in the document: by what kind it was, never the thing itself.
 */
export const watch = (target: Page | BrowserContext, names: string[]) =>
  target.addInitScript((names) => {
    const seen = new Set<string>();
    const parts: Record<string, string> = {
      canvas: 'canvas',
      toast: '[data-sonner-toast]',
      dialog: '[role="dialog"], [role="alertdialog"]',
      shell: 'nav, header',
      field: 'input, textarea',
      record: '[data-testid="account-record"], [data-testid="home-hide-amounts"]',
    };
    const look = () => {
      const root = document.documentElement;
      if (!root) return;
      if (names.some((name) => root.outerHTML.includes(name))) seen.add('text');
      if (document.title && document.title !== 'Magermoney') seen.add('title');
      // The lock screen has a field of its own, for the PIN.
      for (const [kind, selector] of Object.entries(parts))
        for (const part of document.querySelectorAll(selector))
          if (!part.closest('[data-slot="lock-screen"]')) seen.add(kind);
      const focus = document.activeElement;
      if (focus && focus !== document.body && focus !== root)
        if (!focus.closest('[data-slot="lock-screen"]')) seen.add('focus');
    };
    new MutationObserver(look).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    document.addEventListener('focusin', look, true);
    Object.assign(window, { seen, look });
  }, names);
export type Watched = Window & { seen: Set<string>; look: () => void };
export const seen = (page: Page) =>
  page.evaluate(() => {
    const { seen, look } = window as unknown as Watched;
    look();
    return [...seen].sort();
  });
export const forget = (page: Page) =>
  page.evaluate(() => (window as unknown as Watched).seen.clear());

export const lockScreen = (page: Page) => page.locator('[data-slot="lock-screen"]');
export const closed = (page: Page) => expect(lockScreen(page).getByRole('heading')).toBeVisible();

/** Sets the PIN once the device has said there is none. */
export const setPin = (page: Page, pin = PIN) =>
  expect.poll(() => deviceLock(page, 'enroll', pin, pin), { timeout: 15_000 }).toBe('ok');
