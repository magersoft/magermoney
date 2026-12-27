import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import { storageState } from './support/demo-user';
import { closed, deviceLock, PIN, seen, setPin, watch } from './support/device-lock';

/** Chromium alone has a stand-in for the key a device keeps. The rest is in `device-lock.spec.ts`. */

/** The opening balance of the fixture's account. */
const AMOUNT = '734';

test('with every window closed and no network, the PIN and the passkey both open it', async ({
  playwright,
  environment,
  person,
}) => {
  const account = await person.createAccount('Offline account');
  const origin = environment.web.replace('//127.0.0.1:', '//localhost:');
  const url = `${origin}/accounts/${account.id}`;
  const profile = mkdtempSync(join(tmpdir(), 'task-120-'));
  const start = (offline: boolean) =>
    playwright.chromium.launchPersistentContext(profile, {
      offline,
      viewport: { width: 390, height: 844 },
    });
  /** A key kept by the device itself. */
  const authenticator = async (page: Page) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    return { cdp, authenticatorId };
  };
  let context = await start(false);
  try {
    let page = context.pages()[0] ?? (await context.newPage());
    await page.goto(`${origin}/sign-in`);
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await page.evaluate(
      ({ name, value }) => localStorage.setItem(name, value),
      storageState(await person.session()).origins[0]!.localStorage[0]!,
    );
    await page.goto(url);
    await expect(page.getByTestId('account-card')).toContainText(AMOUNT);
    await setPin(page);
    await closed(page);
    expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
    let key;
    {
      const { cdp, authenticatorId } = await authenticator(page);
      expect(await deviceLock(page, 'enrollPasskey', PIN)).toBe('ok');
      const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
      expect(credentials).toHaveLength(1);
      key = credentials[0]!;
    }
    await page.waitForTimeout(1500); // Longer than the second within which the cache is saved.
    await context.close();

    context = await start(true);
    await watch(context, [account.name, AMOUNT, person.email, 'Записать']);
    page = context.pages()[0] ?? (await context.newPage());
    const device = await authenticator(page);
    // What the browser itself kept of the files must not stand in for the precache.
    await device.cdp.send('Network.clearBrowserCache');
    await page.goto(url);
    await closed(page);
    expect(
      await page.evaluate(() =>
        fetch('/no-such-file').then(
          (r) => r.ok,
          () => false,
        ),
      ),
    ).toBe(false);
    expect(await seen(page)).toEqual([]);
    const card = page.getByTestId('account-card');

    {
      const { cdp, authenticatorId } = device;
      await cdp.send('WebAuthn.addCredential', { authenticatorId, credential: key });
      expect(await deviceLock(page, 'passkey')).toBe('ok');
      await expect(card).toContainText(AMOUNT);
      expect(await deviceLock(page, 'lockNow')).toBe('ok');
      await closed(page);
      // The provider is gone: its question has nobody to answer, and the PIN does not wait for it.
      await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
      const asked = deviceLock(page, 'passkey');
      await closed(page);
      expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
      await expect(card).toContainText(AMOUNT);
      expect(await asked).not.toBe('ok');
      await page.reload();
      await closed(page);
    }
    expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
    await expect(card).toContainText(AMOUNT);
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
