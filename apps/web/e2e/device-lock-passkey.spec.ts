import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import { storageState } from './support/demo-user';
import { closed, deviceLock, lockScreen, PIN, seen, setPin, watch } from './support/device-lock';
import { slowFrames } from './support/slow-frames';

/** Chromium alone has a stand-in for the key a device keeps. The rest is in `device-lock.spec.ts`. */

/** The opening balance of the fixture's account. */
const AMOUNT = '734';

/** A key kept by the device itself. */
async function authenticator(page: Page) {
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
}

test('with every window closed and no network, the PIN and the passkey both open it', async ({
  playwright,
  environment,
  person,
}) => {
  const account = await person.createAccount('Offline account');
  const origin = environment.web.replace('//127.0.0.1:', '//localhost:');
  const url = `${origin}/accounts/${account.id}`;
  const profile = mkdtempSync(join(tmpdir(), 'task-120-'));
  const start = async (offline: boolean) => {
    const context = await playwright.chromium.launchPersistentContext(profile, {
      offline,
      viewport: { width: 390, height: 844 },
    });
    await slowFrames(context);
    return context;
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
      // The key is there, and the device has not recognised the person: it does not open.
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
      expect(await deviceLock(page, 'passkey')).not.toBe('ok');
      await closed(page);
      expect(await seen(page)).toEqual([]);
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });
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

for (const locale of ['ru', 'en'])
  test(`the passkey is added, used, replaced and removed by keyboard, in ${locale}`, async ({
    page,
    environment,
    person,
  }) => {
    await person.api('GET', '/me');
    await person.api('PATCH', '/me', { locale });
    const origin = environment.web.replace('//127.0.0.1:', '//localhost:');
    await page.goto(`${origin}/sign-in`);
    await page.evaluate(
      ({ name, value }) => localStorage.setItem(name, value),
      storageState(await person.session()).origins[0]!.localStorage[0]!,
    );
    const { cdp, authenticatorId } = await authenticator(page);
    const keys = async () =>
      (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials.length;
    const field = page.locator('[data-slot="pin-field"] input');
    const row = (name: string) => page.getByTestId(`lock-row-${name}`).locator('> button');
    const press = async (id: string) => {
      await page.getByTestId(id).focus();
      await page.keyboard.press('Enter');
    };
    /** One press on the closed screen, with no digit typed. */
    const open = async () => {
      await closed(page);
      await press('lock-passkey');
      await expect(lockScreen(page)).toHaveCount(0);
      await expect(page.getByTestId('lock-notice')).toBeFocused();
    };
    /** The focus is led from the PIN to each button, so nothing is looked for. */
    const add = async (pin: string) => {
      await field.focus();
      await page.keyboard.type(pin);
      await expect(page.getByTestId('key-create')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('key-try')).toBeFocused();
      await page.keyboard.press('Enter');
    };

    await page.goto(`${origin}/settings/lock`);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await setPin(page);
    await closed(page);
    await field.focus();
    await page.keyboard.type(PIN);
    await row('device').focus();
    await page.keyboard.press('Enter');
    await add(PIN);
    await open();
    expect(await keys()).toBe(1);

    await row('device').focus();
    await page.keyboard.press('Enter');
    await press('key-replace');
    await add(PIN);
    await open();

    // The forgotten PIN is changed by the device's check alone, with no sign-in.
    const next = '246801';
    await row('change').focus();
    await page.keyboard.press('Enter');
    await press('change-by');
    await expect(field.first()).toBeFocused();
    for (const digits of [next, next]) await page.keyboard.type(digits);
    await page.keyboard.press('Enter');
    await open();

    await row('device').focus();
    await page.keyboard.press('Enter');
    await press('key-remove');
    await expect(field).toBeFocused();
    await page.keyboard.type(next);
    await page.keyboard.press('Enter');
    await closed(page);
    await expect(page.getByTestId('lock-passkey')).toHaveCount(0);
    await field.focus();
    await page.keyboard.type(next);
    await expect(page.getByTestId('lock-notice')).toBeFocused();
  });
