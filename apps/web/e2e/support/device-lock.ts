import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { previewDirectory } from './environment';

/**
 * Opens and sets the device lock of the built PWA through its own module, the
 * way its buttons do (TASK-121). The page is asked from outside: nothing here
 * is in the build people get.
 */

const assets = () => join(import.meta.dirname, '../..', previewDirectory(), 'assets');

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
  const [url] = chunksWith('PBKDF2');
  if (!url) throw new Error('The PIN module is not in the build');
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
