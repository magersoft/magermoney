import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

/**
 * The scene on Home, in a real browser (docs/design/direction.md, «Рельеф»): one
 * WebGL context, no frames at rest, and every figure on the screen whether or
 * not the scene is. A unit test has no WebGL, so what only a browser can answer
 * is asked here.
 */
const EMAIL_PREFIX = process.env.E2E_EMAIL_PREFIX ?? 'e2e-';
const EMAIL_DOMAIN = '@magermoney.test';

type Probe = { draws: number; contexts: number };
type Watched = Window & { __gl: Probe };

const admin = () =>
  createClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_SERVICE_ROLE_KEY!);

let userId: string;
let session: { access_token: string };
let accountId: string;

/** The first day of a month `back` months ago, as the sheet's import writes it. */
const firstDay = (back: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth() - back, 1)).toISOString().slice(0, 10);
};

test.beforeAll(async () => {
  const email = `${EMAIL_PREFIX}relief-${Date.now()}-${crypto.randomUUID().slice(0, 8)}${EMAIL_DOMAIN}`;
  const { data: created, error } = await admin().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  userId = created.user!.id;
  const { data: link } = await admin().auth.admin.generateLink({ type: 'magiclink', email });
  const anon = createClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_ANON_KEY!);
  const { data: signedIn } = await anon.auth.verifyOtp({
    token_hash: link.properties!.hashed_token,
    type: 'magiclink',
  });
  session = signedIn.session!;

  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${process.env.E2E_API_URL}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${session.access_token}`,
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(res.ok, `${method} ${path} answered ${res.status}`).toBe(true);
    return (await res.json()) as { id: string };
  };
  await api('GET', '/me');
  await api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD', 'EUR'] });
  const account = await api('POST', '/accounts', {
    name: 'Main',
    bank: 'Main',
    country: 'PT',
    currency: 'USD',
    kind: 'bank_account',
    openingBalance: { amount: '10000' },
  });
  accountId = account.id;
  const category = await api('POST', '/expense-categories', { name: 'Home', icon: '🏠' });
  await api('POST', '/expenses', {
    name: 'Rent',
    amount: '1127',
    currency: 'USD',
    categoryId: category.id,
    period: 'monthly',
    billingDay: 5,
    isEssential: true,
    activeFrom: firstDay(1),
  });
  // Last month from the sheet at $9 000, so there are two heights and a change between them.
  const id = crypto.randomUUID();
  const { error: snapshotError } = await admin()
    .from('snapshots')
    .insert({ id, user_id: userId, month: firstDay(1), kind: 'legacy', taken_on: null });
  if (snapshotError) throw snapshotError;
  const { error: totalsError } = await admin()
    .from('snapshot_totals')
    .insert({ snapshot_id: id, user_id: userId, currency: 'USD', amount: '9000' });
  if (totalsError) throw totalsError;
});

test.afterAll(async () => {
  if (userId) await admin().auth.admin.deleteUser(userId);
});

/** Counts what the page asks of WebGL, from before its first script. */
async function open(page: Page, { webgl = true, path = '/' } = {}) {
  await page.addInitScript(
    ([key, value, has]) => {
      localStorage.setItem(key as string, value as string);
      const gl: Probe = { draws: 0, contexts: 0 };
      (window as unknown as Watched).__gl = gl;
      if (!has) {
        Object.defineProperty(window, 'WebGL2RenderingContext', { value: undefined });
        HTMLCanvasElement.prototype.getContext = () => null;
        return;
      }
      const proto = WebGL2RenderingContext.prototype as unknown as Record<
        string,
        (...args: unknown[]) => unknown
      >;
      for (const name of [
        'drawElements',
        'drawArrays',
        'drawElementsInstanced',
        'drawArraysInstanced',
      ]) {
        const draw = proto[name]!;
        proto[name] = function (...args) {
          gl.draws += 1;
          return draw.apply(this, args);
        };
      }
      const seen = new WeakSet<object>();
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        ...args: unknown[]
      ) {
        const context = (getContext as (...a: unknown[]) => object | null).apply(this, args);
        if (context && String(args[0]).startsWith('webgl') && !seen.has(context)) {
          seen.add(context);
          gl.contexts += 1;
        }
        return context;
      } as typeof getContext;
    },
    [
      `sb-${new URL(process.env.E2E_SUPABASE_URL!).hostname.split('.')[0]}-auth-token`,
      JSON.stringify(session),
      webgl,
    ] as const,
  );
  await page.goto(path);
}

const stage = (page: Page) => page.locator('[data-slot="relief-stage"]');
const months = (page: Page) => page.locator('input.relief-slider');
const drawing = (page: Page) => page.locator('.relief-drawing path');
const probe = (page: Page) => page.evaluate(() => (window as unknown as Watched).__gl);

/** The figures a person came for. They never depend on the picture. */
async function figuresStand(page: Page) {
  await expect(page.getByTestId('capital-total')).toContainText('10 000');
  /* The month before is known only as a total, so the change is one amount in words and no bar. */
  await expect(page.getByTestId('dash-since')).toContainText('1 000');
  await expect(page.getByTestId('history-unsplit-why')).toBeVisible();
}

/** Waits until a second has gone by with nothing drawn, and gives the count. */
async function settled(page: Page): Promise<number> {
  let last = -1;
  await expect
    .poll(
      async () => {
        const { draws } = await probe(page);
        const still = draws === last;
        last = draws;
        return still;
      },
      { intervals: [1000], timeout: 20_000 },
    )
    .toBe(true);
  return last;
}

test('draws one scene, hidden from a screen reader, and stops drawing', async ({ page }) => {
  await open(page);
  await expect(stage(page)).toHaveAttribute('data-state', 'scene', { timeout: 15_000 });
  await figuresStand(page);
  await expect(page.locator('canvas')).toHaveCount(1);
  await expect(page.locator('[aria-hidden="true"] canvas')).toHaveCount(1);
  expect((await probe(page)).contexts).toBe(1);

  const draws = await settled(page);
  expect(draws).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  expect((await probe(page)).draws).toBe(draws);

  // Reading a month is motion: frames again, and then none again.
  await months(page).press('ArrowLeft');
  await expect(page.getByTestId('history-total')).toContainText('9 000');
  await expect.poll(async () => (await probe(page)).draws).toBeGreaterThan(draws);
  const after = await settled(page);
  await page.waitForTimeout(1000);
  expect((await probe(page)).draws).toBe(after);
  expect((await probe(page)).contexts).toBe(1);
});

test('shows the drawing and every figure without WebGL', async ({ page }) => {
  await open(page, { webgl: false });
  await figuresStand(page);
  await expect(stage(page)).toHaveAttribute('data-state', 'drawing');
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(drawing(page).first()).toBeVisible();
  // The same keys read the same picture.
  await months(page).press('ArrowLeft');
  await expect(page.getByTestId('history-total')).toContainText('9 000');
  await page.getByTestId('history-now').click();
  await expect(page.getByTestId('history-total')).toHaveCount(0);
});

test('goes back to the drawing when the context is lost, and returns with it', async ({ page }) => {
  await open(page);
  await expect(stage(page)).toHaveAttribute('data-state', 'scene', { timeout: 15_000 });
  await settled(page);
  const restore = await page.evaluateHandle(() => {
    const gl = document.querySelector('canvas')!.getContext('webgl2')!;
    const extension = gl.getExtension('WEBGL_lose_context')!;
    extension.loseContext();
    return extension;
  });
  await expect(stage(page)).toHaveAttribute('data-state', 'drawing');
  await expect(drawing(page).first()).toBeVisible();
  await figuresStand(page);
  await restore.evaluate((extension) => extension.restoreContext());
  await expect(stage(page)).toHaveAttribute('data-state', 'scene');
});

test.describe('with reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('shows the scene as one still frame', async ({ page }) => {
    await open(page);
    await expect(stage(page)).toHaveAttribute('data-state', 'scene', { timeout: 15_000 });
    // The figures may arrive after the scene and redraw it, once.
    await page.waitForTimeout(500);
    const first = (await probe(page)).draws;
    await page.waitForTimeout(1500);
    expect((await probe(page)).draws).toBe(first);
    await figuresStand(page);
  });
});

/**
 * The finger that scrolls the page often starts on the picture. Real touches
 * go through the browser's own judgement of what is a scroll, which a pointer
 * event made up in a unit test does not.
 */
test.describe('under a finger', () => {
  test.use({ viewport: { width: 390, height: 640 }, hasTouch: true, isMobile: true });

  const swipe = async (
    page: Page,
    from: { x: number; y: number },
    by: { x: number; y: number },
  ) => {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, at?: { x: number; y: number }) =>
      cdp.send('Input.dispatchTouchEvent', {
        type: type as 'touchStart',
        touchPoints: at ? [at] : [],
      });
    await touch('touchStart', from);
    for (let i = 1; i <= 12; i += 1) {
      await touch('touchMove', { x: from.x + (by.x * i) / 12, y: from.y + (by.y * i) / 12 });
      await page.waitForTimeout(16);
    }
    await touch('touchEnd');
  };
  const screens = [
    { name: 'Home', path: () => '/', month: 'history-month' },
    { name: 'an account', path: () => `/accounts/${accountId}`, month: 'account-year-reading' },
  ];

  for (const { name, path, month } of screens)
    test(`scrolls ${name} from the picture without changing the month`, async ({ page }) => {
      await open(page, { path: path() });
      await expect(stage(page)).toHaveAttribute('data-state', 'scene', { timeout: 15_000 });
      const reading = page.getByTestId(month);
      const before = await reading.innerText();
      // Every month that was on the screen for a moment counts, not only the last one.
      await reading.evaluate((element) => {
        const seen = ((window as unknown as { __read: string[] }).__read = [] as string[]);
        new MutationObserver(() => seen.push((element as HTMLElement).innerText)).observe(element, {
          subtree: true,
          childList: true,
          characterData: true,
        });
      });
      const box = (await stage(page).boundingBox())!;
      const y = Math.min(box.y + box.height - 10, 520);

      await swipe(page, { x: 250, y }, { x: 20, y: -200 });
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(40);
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => (window as unknown as { __read: string[] }).__read)).toEqual(
        [],
      );
      expect(await reading.innerText()).toBe(before);

      // Along the months it does read: the same finger, turned.
      await page.evaluate(() => scrollTo(0, 0));
      const at = (await stage(page).boundingBox())!;
      await swipe(page, { x: 350, y: at.y + 60 }, { x: -30, y: 6 });
      await expect.poll(() => reading.innerText()).not.toBe(before);
    });
});

/**
 * Text at 200 % on the two phones: nothing leaves the screen, and the bar keeps
 * all four tabs in reach. Every row that wraps for this is only seen here.
 */
for (const viewport of [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
])
  test.describe(`at ${viewport.width} px with text twice as large`, () => {
    test.use({ viewport });

    for (const path of ['/', '/accounts', '/close', '/plan?tab=expenses'])
      test(`keeps ${path} whole`, async ({ page }) => {
        await page.addInitScript(() =>
          document.addEventListener('DOMContentLoaded', () => {
            document.documentElement.style.fontSize = '200%';
          }),
        );
        await open(page, { path });
        await expect(page.locator('main h1, main h2').first()).toBeAttached();
        if (path === '/') await figuresStand(page);

        const wide = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(wide).toBe(0);
        const tab = (await page.getByTestId('tab-goals').boundingBox())!;
        expect(tab.x + tab.width).toBeLessThanOrEqual(viewport.width);
        expect(tab.width).toBeGreaterThanOrEqual(44);
      });
  });
