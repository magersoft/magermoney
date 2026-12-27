import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

/**
 * The scene on Home, in a real browser (docs/design/direction.md, «Вал»): one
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

/** The first day of a month `back` months ago, as the sheet's import writes it. */
const firstDay = (back: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth() - back, 1)).toISOString().slice(0, 10);
};

test.beforeAll(async () => {
  const email = `${EMAIL_PREFIX}shaft-${Date.now()}-${crypto.randomUUID().slice(0, 8)}${EMAIL_DOMAIN}`;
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
  };
  await api('GET', '/me');
  await api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD', 'EUR'] });
  await api('POST', '/accounts', {
    name: 'Main',
    bank: 'Main',
    country: 'PT',
    currency: 'USD',
    kind: 'bank_account',
    openingBalance: { amount: '10000' },
  });
  // Last month from the sheet at $9 000, so the shaft has a mark and a piece past it.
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
async function open(page: Page, { webgl = true } = {}) {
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
  await page.goto('/');
}

const stage = (page: Page) => page.locator('[data-slot="shaft-stage"]');
const probe = (page: Page) => page.evaluate(() => (window as unknown as Watched).__gl);

/** The figures a person came for. They never depend on the picture. */
async function figuresStand(page: Page) {
  await expect(page.getByTestId('capital-total')).toContainText('10 000');
  await expect(page.getByTestId('dash-since')).toContainText('1 000');
  await expect(page.getByTestId('dash-since-saved')).toContainText('1 000');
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

  // Changing the cut is motion: frames again, and then none again.
  await page.getByTestId('segment-currency').click();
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
  const saved = page.locator('[data-disc="saved"]');
  await expect(saved).toBeVisible();
  // The controls work the same picture.
  await page.getByTestId('segment-currency').click();
  await page.getByTestId('dash-part-USD').click();
  await expect(page.getByTestId('dash-part-detail')).toContainText('10 000');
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
  await expect(page.locator('[data-disc="saved"]')).toBeVisible();
  await figuresStand(page);
  await restore.evaluate((extension) => extension.restoreContext());
  await expect(stage(page)).toHaveAttribute('data-state', 'scene');
});

test.describe('with reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('shows the scene as one still frame', async ({ page }) => {
    await open(page);
    await expect(stage(page)).toHaveAttribute('data-state', 'scene', { timeout: 15_000 });
    const first = (await probe(page)).draws;
    await page.waitForTimeout(1500);
    expect((await probe(page)).draws).toBe(first);
    await figuresStand(page);
  });
});
