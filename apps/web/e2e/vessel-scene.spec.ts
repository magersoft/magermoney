import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { client } from './support/demo-user';
import { chunksWith, closed, deviceLock, PIN, setPin } from './support/device-lock';
import { monthBack } from './support/sheet-months';

/**
 * The vessel of Home in a real browser (docs/design/direction.md, «Сосуд»): the
 * flat drawing is there at once, the lit one takes its place, and no frame is
 * drawn that nobody sees or nothing moves in. A unit test has no WebGL and no
 * layout, so what only a browser can answer is asked here.
 */
type Probe = { draws: number; contexts: number; canvas: HTMLCanvasElement | null };
type Watched = Window & {
  __gl: Probe;
  __seen: { shift: number; zero: boolean; bare: boolean };
};

/** Last month closed at $1 000 and $900 now, on a plan of $600: a hundred is gone and there is a fact. */
async function plan(person: Person) {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
  const { id: account } = await person.createAccount('Vessel account');
  await person.api('POST', '/budgets', {
    name: 'Everything',
    monthlyLimit: '600',
    currency: 'USD',
    activeFrom: '2024-01-01',
  });
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const id = crypto.randomUUID();
  const insert = async (table: string, row: object) => {
    const { error } = await admin.from(table).insert(row);
    if (error) throw new Error('Could not seed ' + table);
  };
  await insert('snapshots', {
    id,
    user_id: person.id,
    month: monthBack(1).firstDay,
    kind: 'closed',
    taken_on: monthBack(0).firstDay,
    planned_outgo_usd: '600',
  });
  await insert('snapshot_balances', {
    snapshot_id: id,
    user_id: person.id,
    account_id: account,
    amount: '1000',
    currency: 'USD',
  });
  await person.api('POST', `/accounts/${account}/balances`, { amount: '900' });
}

/** Counts what the page asks of WebGL and what it shows on the way, from before its first script. */
async function watch(page: Page, webgl = true) {
  await page.addInitScript((has) => {
    const watched = window as unknown as Watched;
    const gl: Probe = (watched.__gl = { draws: 0, contexts: 0, canvas: null });
    const seen: Watched['__seen'] = (watched.__seen = { shift: 0, zero: false, bare: false });
    new MutationObserver(() => {
      const card = document.querySelector('[data-testid="dash-vessel"]');
      if (!card) return;
      if (/(^|[^\d\s])\s*0,00/.test(card.textContent ?? '')) seen.zero = true;
      if (!card.querySelector('.vessel-body') && !card.querySelector('canvas')) seen.bare = true;
    }).observe(document, { subtree: true, childList: true, characterData: true });
    if (PerformanceObserver.supportedEntryTypes.includes('layout-shift'))
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          seen.shift += (entry as unknown as { value: number }).value;
      }).observe({ type: 'layout-shift', buffered: true });
    if (!has) {
      Object.defineProperty(window, 'WebGL2RenderingContext', { value: undefined });
      HTMLCanvasElement.prototype.getContext = () => null;
      return;
    }
    const draw = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function (...args) {
      gl.draws += 1;
      draw.apply(this, args);
    };
    const known = new WeakSet<object>();
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: unknown[]
    ) {
      const context = (getContext as (...a: unknown[]) => object | null).apply(this, args);
      if (context && args[0] === 'webgl2' && !known.has(context)) {
        known.add(context);
        gl.contexts += 1;
        gl.canvas = this;
      }
      return context;
    } as typeof getContext;
  }, webgl);
}
async function open(page: Page, person: Person, webgl = true) {
  await watch(page, webgl);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await expect(page.getByTestId('vessel-headline')).toContainText('500');
}

const glass = (page: Page) => page.locator('.vessel-glass');
const lit = (page: Page) => expect(glass(page)).toHaveAttribute('data-lit', { timeout: 15_000 });
const flat = async (page: Page) => {
  await expect(glass(page)).not.toHaveAttribute('data-lit');
  await expect(page.locator('.vessel-surface')).toBeAttached();
};
const probe = (page: Page) =>
  page.evaluate(() => {
    const { draws, contexts } = (window as unknown as Watched).__gl;
    return { draws, contexts };
  });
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
/** Every figure the vessel stands for, in words beside it. */
async function named(page: Page) {
  await expect(page.getByTestId('vessel-plan')).toContainText('600');
  await expect(page.getByTestId('vessel-gone')).toContainText('100');
  await expect(page.getByTestId('vessel-headline')).toContainText('500');
}
const loseContext = (page: Page) =>
  page.evaluateHandle(() => {
    const gl = (window as unknown as Watched).__gl.canvas!.getContext('webgl2')!;
    const extension = gl.getExtension('WEBGL_lose_context')!;
    extension.loseContext();
    return extension;
  });

test.beforeEach(({ person }) => plan(person));

test('is filled once, stands still, and is stirred by a finger', async ({ page, person }) => {
  await open(page, person);
  await lit(page);
  await named(page);
  await expect(page.locator('[aria-hidden="true"] canvas')).toHaveCount(1);
  const rest = await settled(page);
  expect(rest).toBeGreaterThan(0);

  await glass(page).click({ position: { x: 60, y: 120 } });
  await expect.poll(async () => (await probe(page)).draws).toBeGreaterThan(rest + 3);
  await settled(page);

  // Coming back takes the same context and one still frame, not the pouring again.
  await page.getByTestId('tab-accounts').click();
  await expect(glass(page)).toHaveCount(0);
  const away = (await probe(page)).draws;
  await page.getByTestId('tab-home').click();
  await lit(page);
  expect((await settled(page)) - away).toBeLessThan(6);
  expect((await probe(page)).contexts).toBe(1);
});

test('comes in one piece: no zero for an amount, no empty card, nothing jumps', async ({
  page,
  person,
}) => {
  await open(page, person);
  await lit(page);
  await settled(page);
  // And once more with everything on the device already.
  for (let i = 0; i < 2; i += 1) {
    const seen = await page.evaluate(() => (window as unknown as Watched).__seen);
    expect.soft(seen.zero).toBe(false);
    expect.soft(seen.bare).toBe(false);
    expect.soft(seen.shift).toBeLessThan(0.02);
    await page.reload();
    await lit(page);
  }
});

test('is a drawing with every name beside it without WebGL', async ({ page, person }) => {
  await open(page, person, false);
  await flat(page);
  await named(page);
  await page.waitForTimeout(1500);
  await flat(page);
  await expect(page.locator('canvas')).toHaveCount(0);
});

// The bundler may put what every screen needs into a file this small, and Home
// would then not open without it (`manualChunks` in vite.config.ts).
test.describe('without the file of the scene', () => {
  test.use({ serviceWorkers: 'block' });

  test('stays the drawing, full', async ({ page, person }) => {
    const relief = new Set(chunksWith('WebGLRenderer'));
    const [scene, ...more] = chunksWith('webglcontextrestored').filter((c) => !relief.has(c));
    expect(more).toEqual([]);
    let asked = 0;
    await page.route(`**${scene}`, (route) => {
      asked += 1;
      return route.abort();
    });
    await open(page, person);
    await expect.poll(() => asked).toBeGreaterThan(0);
    await flat(page);
    await named(page);
  });
});

test('goes back to the drawing when the context is lost, and returns with it', async ({
  page,
  person,
}) => {
  await open(page, person);
  await lit(page);
  await settled(page);
  const context = await loseContext(page);
  await flat(page);
  await named(page);
  await context.evaluate((extension) => extension.restoreContext());
  await lit(page);
  await settled(page);
});

test('stops at once in the background and off the screen', async ({ page, person }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await open(page, person);
  await lit(page);
  await settled(page);
  const stir = () => glass(page).click({ position: { x: 60, y: 120 } });
  const still = async () => {
    await page.waitForTimeout(200);
    const { draws } = await probe(page);
    await page.waitForTimeout(700);
    expect((await probe(page)).draws).toBe(draws);
  };

  await stir();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await still();
  await page.evaluate(() => scrollTo(0, 0));
  await settled(page);

  await stir();
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await still();
});

test('leaves nothing behind the lock, and is drawn again with it open', async ({
  page,
  person,
}) => {
  await open(page, person);
  await lit(page);
  await setPin(page);
  await closed(page);
  await expect(page.locator('canvas')).toHaveCount(0);
  const { draws } = await probe(page);
  await page.waitForTimeout(1000);
  expect((await probe(page)).draws).toBe(draws);

  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  await lit(page);
  await named(page);
  await settled(page);
});

test.describe('with reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('is one still picture, whatever is done to it', async ({ page, person }) => {
    await open(page, person);
    await lit(page);
    const still = await settled(page);
    expect(still).toBeLessThan(6);
    await glass(page).click({ position: { x: 60, y: 120 } });
    await page.waitForTimeout(700);
    expect((await probe(page)).draws).toBe(still);
  });
});

for (const width of [390, 320])
  test(`keeps every name whole at ${width} px with text twice as large`, async ({
    page,
    person,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() =>
      document.addEventListener('DOMContentLoaded', () => {
        document.documentElement.style.fontSize = '200%';
      }),
    );
    await open(page, person);
    await named(page);
    const cut = await page.evaluate(() => {
      const card = document.querySelector('[data-testid="dash-vessel"]')!;
      const edge = card.getBoundingClientRect();
      return {
        wide: document.documentElement.scrollWidth - innerWidth,
        out: Array.from(card.querySelectorAll('li, h2, p, [data-slot=amount-lockup]')).filter(
          (el) => {
            const box = el.getBoundingClientRect();
            return box.width > 1 && (box.left < edge.left - 1 || box.right > edge.right + 1);
          },
        ).length,
      };
    });
    expect(cut).toEqual({ wide: 0, out: 0 });
  });
