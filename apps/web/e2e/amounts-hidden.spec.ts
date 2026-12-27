import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import { client } from './support/demo-user';

/**
 * Hidden amounts in the built PWA (phase 6, spec §3), in Chromium and WebKit:
 * the two moments a component test cannot vouch for, the first frames of a
 * cold start and a second window of the same browser.
 */

/** The opening balance of the fixture's account, as either half of the figure prints it. */
const AMOUNT = '734';

/** Notes any amount whenever it is readable, even for one frame, from the first byte on. */
const watch = (page: Page) =>
  page.addInitScript((amount) => {
    const seen = window as unknown as { amountSeen: boolean };
    seen.amountSeen = false;
    // Ids and addresses are random and may hold the same digits; nobody reads those.
    const spoken = ['aria-label', 'aria-valuetext', 'aria-description', 'title', 'alt', 'value'];
    const look = () => {
      if (seen.amountSeen) return;
      const text = [document.title];
      // One line for each block: a sign that ends one row does not stand before the next.
      const lines = new Map<Element | null, string>();
      const nodes = document.createTreeWalker(document, NodeFilter.SHOW_TEXT);
      while (nodes.nextNode()) {
        const node = nodes.currentNode as Text;
        const block = node.parentElement!.closest('li, button, p, div, label, option, body');
        lines.set(block, (lines.get(block) ?? '') + node.data);
      }
      text.push(...lines.values());
      for (const el of document.querySelectorAll(spoken.map((a) => `[${a}]`).join()))
        text.push(...spoken.map((a) => el.getAttribute(a) ?? ''));
      for (const el of document.querySelectorAll('input, textarea'))
        text.push((el as HTMLInputElement).value);
      // The known one, however it is printed, and any number next to a currency sign.
      seen.amountSeen = text.some((t) => t.includes(amount) || /[$€₽]\s?\d|\d\s?[$€₽]/.test(t));
    };
    new MutationObserver(look).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  }, AMOUNT);
const amountSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { amountSeen: boolean }).amountSeen);

/** The choice reached the device. The page masks first and writes after, so its look does not tell. */
const hiddenOnDevice = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<boolean>((resolve, reject) => {
        const request = indexedDB.open('magermoney-privacy');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const rows = db.transaction('owners').objectStore('owners').getAll();
          rows.onsuccess = () => {
            db.close();
            resolve(rows.result.some((row: { hidden: boolean }) => row.hidden));
          };
        };
      }),
  );

/** Two months before now: a total from the sheet, then a close, so there is a change and its reasons. */
async function closeMonths(userId: string, accountId: string) {
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const now = new Date();
  const first = (back: number) =>
    new Date(Date.UTC(now.getFullYear(), now.getMonth() - back, 1)).toISOString().slice(0, 10);
  const months = [2, 1].map((back) => ({ back, id: crypto.randomUUID() }));
  const insert = async (table: string, rows: Record<string, unknown>[]) => {
    const { error } = await admin.from(table).insert(rows);
    if (error) throw new Error(`Could not seed ${table}`);
  };
  await insert(
    'snapshots',
    months.map(({ back, id }) => ({
      id,
      user_id: userId,
      month: first(back),
      kind: 'closed',
      taken_on: first(back - 1),
      planned_outgo_usd: '120',
      comment: `Осталось $ ${AMOUNT}`,
    })),
  );
  await insert(
    'snapshot_balances',
    months.map(({ back, id }) => ({
      snapshot_id: id,
      user_id: userId,
      account_id: accountId,
      amount: back === 1 ? '734.29' : '512.4',
      currency: 'USD',
    })),
  );
  await insert(
    'snapshot_rates',
    months.flatMap(({ id }) =>
      [
        ['EUR', '1.1'],
        ['RUB', '0.01'],
      ].map(([base, value]) => ({ snapshot_id: id, user_id: userId, base, value_in_usd: value })),
    ),
  );
  return first(1).slice(0, 7);
}

/** A second account and money moved to it, with the amount in the note as well. */
async function moveMoney(
  api: (method: string, path: string, body?: unknown) => Promise<Response>,
  fromAccountId: string,
) {
  const { id: toAccountId } = await (
    await api('POST', '/accounts', {
      name: 'Second pocket',
      bank: 'PWA test provider',
      country: 'PT',
      currency: 'USD',
      kind: 'cash',
      note: `Держать ${AMOUNT}`,
      openingBalance: { amount: '1' },
    })
  ).json();
  const moved = await api('POST', '/transfers', {
    fromAccountId,
    toAccountId,
    amountSent: '7.34',
    note: `Было ${AMOUNT}`,
  });
  return { toAccountId: toAccountId as string, id: (await moved.json()).id as string };
}

test('a cold start never shows an amount that was hidden before it', async ({ page, person }) => {
  const account = await person.createAccount('Hidden amounts account');
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const month = await closeMonths(person.id, account.id);
  const transfer = await moveMoney(person.api, account.id);
  const row = page.getByRole('link', { name: account.name });
  const stage = page.locator('[data-slot="relief-stage"]');
  const screens = [
    { path: '/accounts', holds: row },
    { path: '/', holds: page.getByTestId('capital-total'), relief: true },
    { path: `/accounts/${account.id}`, holds: page.getByTestId('account-card'), relief: true },
    { path: `/results/${month}`, holds: page.getByTestId('month-change'), relief: true },
    { path: '/transfers', holds: page.getByTestId(`transfer-${transfer.id}`) },
    { path: `/accounts/${transfer.toAccountId}/edit`, holds: page.getByTestId('account-form') },
    { path: '/settings/rates', holds: page.getByTestId('rate-row-EUR'), said: 'aria-label' },
  ];
  await watch(page);
  await page.goto('/sign-in');
  await person.openSession(page);

  // The watcher does see the amounts of each screen while they are shown, or the rest proves nothing.
  for (const { path, holds, relief } of screens) {
    await page.goto(path);
    await expect(holds).toContainText(/\d/);
    if (relief) await expect(stage).not.toHaveAttribute('data-masked');
    await expect.poll(() => amountSeen(page)).toBe(true);
  }

  await page.goto('/settings');
  const setting = page.getByTestId('settings-hide-amounts');
  await setting.focus();
  await page.keyboard.press('Space');
  await expect(setting).toBeChecked();
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);

  for (const { path, holds, relief, said } of screens) {
    await page.goto(path);
    if (said) await expect(holds.getByRole('button').first()).toHaveAttribute(said, /Сумма скрыта/);
    else await expect(holds).toContainText('Сумма скрыта');
    if (relief) {
      await expect(stage).toHaveAttribute('data-masked', 'true');
      await expect(stage.locator('input')).toHaveCount(0);
    }
    if (path === '/')
      await expect(page.getByTestId('home-hide-amounts')).toHaveAttribute('aria-pressed', 'true');
    // Until the scene has taken over from the drawing, or it was not going to.
    await page.waitForLoadState('networkidle');
    expect(await amountSeen(page), path).toBe(false);
  }
});

test('pressing the eye moves nothing on Home', async ({ page, person }) => {
  const account = await person.createAccount('Still account');
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  await closeMonths(person.id, account.id);
  await page.goto('/sign-in');
  await person.openSession(page);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    const eye = page.getByTestId('home-hide-amounts');
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-slot="reason-bars"]')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState('networkidle');
    const box = (await eye.boundingBox())!;
    expect([box.width, box.height]).toEqual([44, 44]);
    const places = () =>
      page
        .locator('main [data-testid]:not([data-amount] *)')
        .evaluateAll((all) =>
          all.map((el) => [
            (el as HTMLElement).dataset.testid,
            Math.round(el.getBoundingClientRect().top + scrollY),
          ]),
        );
    const shown = await places();
    expect(shown.length).toBeGreaterThan(10);
    await eye.click();
    await expect(page.getByTestId('capital-total')).toContainText('Сумма скрыта');
    expect(await places(), String(width)).toEqual(shown);
    expect(await eye.boundingBox()).toEqual(box);
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
  }
});

test('hiding in one window hides the other, whose reveal and draft are its own', async ({
  page,
  person,
  otherTab,
}) => {
  const account = await person.createAccount('Two windows account');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const eye = page.getByTestId('home-hide-amounts');
  await expect(eye).toHaveAttribute('aria-pressed', 'false');

  const other = await otherTab(`/accounts/${account.id}`);
  const card = other.getByTestId('account-card');
  await expect(card).toContainText(AMOUNT);

  // From the keyboard, and the other window follows without being touched.
  await eye.focus();
  await page.keyboard.press('Enter');
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect(card).toContainText('Сумма скрыта');
  await expect(card).not.toContainText(AMOUNT);

  // Typing is what the other window asks for, and only there.
  await other.getByTestId('account-record').click();
  const field = other.locator('[data-slot="quick-action-amount"] [data-slot="hidden-field"]');
  const amount = other.locator('[data-slot="quick-action-amount"] input');
  await expect(field).toBeVisible();
  await expect(amount).toHaveCount(0);
  await expect(other.getByTestId('balance-note')).toHaveCount(0);
  const reveal = other.getByTestId('reveal-amounts').getByRole('button', { name: 'Показать' });
  await field.click();
  await reveal.click();
  await expect(amount).toBeFocused();
  await amount.fill('55');
  await expect(eye).toHaveAttribute('aria-pressed', 'true');

  // Hiding again takes the reveal back, and the draft waits off the page.
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'false');
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect(field).toBeVisible();
  await expect(amount).toHaveCount(0);

  await field.click();
  await reveal.click();
  await expect(amount).toHaveValue('55');
});

test('a transfer open in another window hides with its note, and comes back where it was left', async ({
  page,
  person,
  otherTab,
}) => {
  const account = await person.createAccount('Moving account');
  const { id } = await moveMoney(person.api, account.id);
  const sent = async () => (await (await person.api('GET', '/transfers')).json()).length;
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const eye = page.getByTestId('home-hide-amounts');
  await expect(eye).toHaveAttribute('aria-pressed', 'false');

  const other = await otherTab('/transfers');
  await other.getByTestId(`transfer-${id}`).press('Enter');
  const form = other.getByTestId('transfer-form');
  const note = form.locator('[data-slot="note-row"] input');
  await note.fill(`Стало ${AMOUNT}`);
  await expect(note).toBeFocused();

  await eye.focus();
  await page.keyboard.press('Enter');
  await expect(form.locator('[data-slot="hidden-field"]')).toHaveCount(3);
  // The sheet, the list under it, and what a person would copy from either.
  const readable = () =>
    other.evaluate(() => {
      getSelection()!.selectAllChildren(document.body);
      const copied = getSelection()!.toString();
      getSelection()!.removeAllRanges();
      const typed = [...document.querySelectorAll('input, textarea')].map(
        (el) => (el as HTMLInputElement).value,
      );
      return [copied, document.body.textContent, ...typed].join(' ');
    });
  expect(await readable()).not.toMatch(/734|7[.,]34/);
  await expect(note).toHaveCount(0);
  const stand = form.locator('[data-slot="note-row"] [data-slot="hidden-field"]');
  await expect(stand).toBeFocused();

  // Deleting and saving ask first; keeping amounts hidden changes nothing.
  const prompt = other.getByTestId('reveal-amounts');
  for (const button of [
    form.getByTestId('transfer-delete'),
    form.locator('[data-slot="quick-action-confirm"]'),
  ]) {
    await button.press('Enter');
    await prompt.getByRole('button', { name: 'Оставить скрытыми' }).press('Enter');
    await expect(prompt).toHaveCount(0);
    await expect(button).toBeFocused();
  }
  expect(await sent()).toBe(1);

  await stand.press('Enter');
  await prompt.getByRole('button', { name: 'Показать' }).press('Enter');
  await expect(note).toBeFocused();
  await expect(note).toHaveValue(`Стало ${AMOUNT}`);
  await form.getByTestId('transfer-delete').press('Enter');
  await expect(form).toHaveCount(0);
  await expect.poll(sent).toBe(0);
});

test('an Enter held on «show» saves and deletes nothing, and a refusal over amounts goes with them', async ({
  page,
  person,
  otherTab,
}) => {
  const account = await person.createAccount('Held key account');
  const { id } = await moveMoney(person.api, account.id);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const eye = page.getByTestId('home-hide-amounts');
  await expect(eye).toHaveAttribute('aria-pressed', 'false');

  const other = await otherTab('/transfers');
  const writes: string[] = [];
  other.on('request', (request) => {
    if (/\/transfers\//.test(request.url()) && !['GET', 'OPTIONS'].includes(request.method()))
      writes.push(request.method());
  });
  await other.getByTestId(`transfer-${id}`).press('Enter');
  const form = other.getByTestId('transfer-form');
  const amount = form.locator('[data-slot="quick-action-amount"] input');
  const save = form.locator('[data-slot="quick-action-confirm"]');
  const prompt = other.getByTestId('reveal-amounts');

  for (const button of [form.getByTestId('transfer-delete'), save]) {
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    // The other window hears of it twice: at once, and when it is on the device.
    await expect.poll(() => hiddenOnDevice(page)).toBe(true);
    await expect(amount).toHaveCount(0);
    await button.press('Enter');
    await expect(prompt.getByRole('button', { name: 'Оставить скрытыми' })).toBeFocused();
    await prompt.getByRole('button', { name: 'Показать' }).focus();
    // The second and later ones are the keyboard's own repeats.
    for (let i = 0; i < 25; i++) {
      await other.keyboard.down('Enter');
      await other.waitForTimeout(40);
    }
    await other.keyboard.up('Enter');
    await expect(prompt).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(amount).toBeVisible();
    expect(writes).toEqual([]);
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
  }

  await amount.fill('99999999');
  await save.press('Enter');
  const toast = other.locator('[data-sonner-toast]');
  await expect(toast).toContainText('не хватает');
  await eye.click();
  await expect(toast).toContainText('Не принято из-за суммы');
  expect(await other.evaluate(() => document.documentElement.outerHTML)).not.toContain(
    'не хватает',
  );
});

test('the focus stays on something live when the button that asked is off', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Empty amount account');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await page.getByTestId('home-hide-amounts').click();
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);
  await page.goto(`/accounts/${account.id}`);
  await page.getByTestId('account-record').click();
  await page.locator('[data-slot="quick-action-confirm"]').press('Enter');
  await page.getByTestId('reveal-amounts').getByRole('button', { name: 'Показать' }).press('Enter');
  await expect(page.locator('[data-slot="quick-action-confirm"]')).toBeDisabled();
  await expect(page.locator('[data-slot="quick-action-amount"] input')).toBeFocused();
});

test('an account that kept a whole card number is renamed offline and shortened', async ({
  page,
  person,
  whileOffline,
}) => {
  const account = await person.createAccount('Old card account');
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  // From before the contract refused it. The number is the published test one.
  const { error } = await admin
    .from('accounts')
    .update({ kind: 'card', card_type: 'debit', card_network: 'Visa 4111 1111 1111 1111' })
    .eq('id', account.id)
    .eq('user_id', person.id);
  if (error) throw new Error('Could not seed the card');
  const saved = async () => {
    const all = await (await person.api('GET', '/accounts')).json();
    return all.find((a: { id: string }) => a.id === account.id);
  };
  const whole = () =>
    page.evaluate(() =>
      [
        document.body.innerHTML,
        ...[...document.querySelectorAll('input')].map((input) => input.value),
      ].some((text) => text.replace(/\s/g, '').includes('411111111111')),
    );
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${account.id}`);
  await expect(page.getByTestId('account-card')).toContainText('Visa •• 1111');
  expect(await whole()).toBe(false);

  await page.goto(`/accounts/${account.id}/edit`);
  const network = page.getByTestId('form-card-network');
  await expect(network).toHaveValue('Visa •• 1111');
  await whileOffline(async () => {
    await page.getByTestId('form-name').fill('Renamed card');
    await page.getByTestId('form-submit').click();
    await expect(page.getByTestId('account-form')).toHaveCount(0);
  });
  await expect.poll(async () => (await saved()).name, { timeout: 15_000 }).toBe('Renamed card');
  await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);

  await page.goto(`/accounts/${account.id}/edit`);
  await expect(network).toHaveValue('Visa •• 1111');
  await network.focus();
  await page.keyboard.press('End');
  for (let i = 0; i < 8; i++) await page.keyboard.press('Backspace');
  await expect(network).toHaveValue('Visa');

  // A number from the keyboard stays whole in its field, where it cannot be saved, until it is erased.
  await page.keyboard.type(' 4111 1111 1111 1111');
  await expect(network).toHaveValue('Visa 4111 1111 1111 1111');
  await expect(network).toHaveAttribute('aria-invalid', 'true');
  await page.getByTestId('form-submit').click();
  await expect(network).toBeFocused();
  expect((await saved()).cardNetwork).toContain('1111 1111');
  await page.keyboard.press('End');
  for (let i = 0; i < 20; i++) await page.keyboard.press('Backspace');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByTestId('form-submit').click();
  await expect.poll(async () => (await saved()).cardNetwork).toBe('Visa');
});

/** Leaves the tab and comes back to it, the way switching to another app does. */
const awayAndBack = (page: Page) =>
  page.evaluate(async () => {
    const turn = (state: string) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    turn('hidden');
    await new Promise((resolve) => setTimeout(resolve, 100));
    turn('visible');
    window.dispatchEvent(new Event('focus'));
  });

test('with a lapsed token and no network, a person who hid nothing keeps the amounts and records a balance', async ({
  page,
  person,
  whileOffline,
}) => {
  const account = await person.createAccount('Offline account');
  const balances = `/accounts/${account.id}/balances`;
  const rows = async () => (await (await person.api('GET', balances)).json()).length;
  const before = await rows();
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${account.id}`);
  const card = page.getByTestId('account-card');
  await expect(card).toContainText(AMOUNT);
  await page.evaluate(() => {
    const seen = window as unknown as { maskSeen: boolean };
    seen.maskSeen = false;
    new MutationObserver(() => {
      seen.maskSeen ||= document.body.textContent!.includes('••••');
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });

  await whileOffline(async () => {
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => /^sb-.*-auth-token$/.test(name))!;
      const session = JSON.parse(localStorage.getItem(key)!);
      const [head, body, signature] = session.access_token.split('.');
      const claims = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')));
      const exp = Math.floor(Date.now() / 1000) - 60;
      const lapsed = btoa(JSON.stringify({ ...claims, exp }))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      session.access_token = [head, lapsed, signature].join('.');
      session.expires_at = exp;
      localStorage.setItem(key, JSON.stringify(session));
    });
    await awayAndBack(page);
    // Longer than any read of the session or the setting may take.
    await page.waitForTimeout(4500);
    await expect(card).toContainText(AMOUNT);

    await page.getByTestId('account-record').click();
    const amount = page.locator('[data-slot="quick-action-amount"] input');
    const note = page.getByTestId('balance-note').locator('input');
    await amount.fill('17');
    await note.fill('в дороге');
    for (const input of [amount, note]) {
      await input.focus();
      await input.evaluate((el: HTMLInputElement) => el.setSelectionRange(1, 1));
      await awayAndBack(page);
      await page.waitForTimeout(300);
      await expect(input).toBeFocused();
      expect(await input.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(1);
    }
    await page.locator('[data-slot="quick-action-confirm"]').click();
    await expect(page.getByTestId('balance-form')).toBeHidden();
    await expect(card).toContainText('17');
    expect(await page.evaluate(() => (window as unknown as { maskSeen: boolean }).maskSeen)).toBe(
      false,
    );
    expect(await rows()).toBe(before);
  });
  await expect.poll(rows, { timeout: 15_000 }).toBe(before + 1);
});

test('the question to show amounts fits a small phone with text twice as large', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Large text account');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await page.getByTestId('home-hide-amounts').click();
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);
  await page.goto(`/accounts/${account.id}`);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await page.getByTestId('account-record').click();
  await page.locator('[data-slot="quick-action-amount"] [data-slot="hidden-field"]').click();
  const dialog = page.getByTestId('reveal-amounts');
  await expect(dialog).toBeVisible();
  await expect
    .poll(async () => {
      const box = (await dialog.boundingBox())!;
      return [box.x, box.y, 320 - box.x - box.width, 568 - box.y - box.height].every((g) => g >= 8);
    })
    .toBe(true);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // Each part can be scrolled to in full, and nothing in it is cut off at the side.
  const parts = [
    dialog.getByRole('heading'),
    dialog.getByRole('button', { name: 'Оставить скрытыми' }),
    dialog.getByRole('button', { name: 'Показать' }),
  ];
  for (const part of parts) {
    await part.scrollIntoViewIfNeeded();
    await expect(part).toBeInViewport({ ratio: 1 });
    expect(await part.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await parts[2]!.click();
  await expect(page.locator('[data-slot="quick-action-amount"] input')).toBeFocused();
});
