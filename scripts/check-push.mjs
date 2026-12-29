/**
 * TASK-198. Run with Node in an isolated Linux test stack (ADR 0037).
 * Use built artifacts, real HTTP, real SQL, a local push service and no external identity provider.
 * All users and keys are generated for this process. No traces or network recordings.
 */
import { createRequire } from 'node:module';
import { readFileSync as read, existsSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { createServer } from 'node:http';
import { createHmac, randomUUID, randomBytes, createECDH } from 'node:crypto';

import assert from 'node:assert/strict';
const web = createRequire(new URL('../apps/web/package.json', import.meta.url));
const apiPackages = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { chromium, webkit } = web('@playwright/test');
const postgres = apiPackages('postgres');
const ece = createRequire(apiPackages.resolve('web-push'))('http_ece');
const site = join(import.meta.dirname, '../apps/web/dist');
const database = process.env.DATABASE_URL;
if (
  !database ||
  !['localhost', '127.0.0.1', 'task-198-postgres'].includes(new URL(database).hostname)
)
  throw new Error('Use an isolated local database');
const sql = postgres(database);
const base = 'http://127.0.0.1:38198';
const user = randomUUID(),
  other = randomUUID(),
  source = randomUUID(),
  expense = randomUUID(),
  category = randomUUID();
await sql.begin(async (tx) => {
  await tx`insert into auth.users(id) values (${user}),(${other})`;
  await tx`insert into accounts(user_id,name,bank,country,currency,kind) values (${user},'Pocket','Test','PT','EUR','cash')`;
  await tx`insert into income_sources(id,user_id,name,gross_amount,currency,active_from,is_primary,pay_days) values (${source},${user},'Paper','100','EUR','2025-01-01',true,array[29]::smallint[])`;
  await tx`insert into expense_categories(id,user_id,name) values (${category},${user},'Test')`;
  await tx`insert into expenses(id,user_id,category_id,name,amount,currency,period,active_from,billing_day) values (${expense},${user},${category},'Trees','10','EUR','monthly','2025-01-01',1)`;
});
try {
  const key = () => {
    const p = createECDH('prime256v1');
    p.generateKeys();
    return p;
  };
  const vapid = key(),
    subscription = key(),
    auth = randomBytes(16);
  const b64 = (data) => data.toString('base64url');
  const secret = b64(randomBytes(32));
  Object.assign(process.env, {
    VAPID_PRIVATE_KEY: b64(
      Buffer.from(vapid.getPrivateKey().toString('hex').padStart(64, '0'), 'hex'),
    ),
    VAPID_PUBLIC_KEY: b64(vapid.getPublicKey()),
    VAPID_SUBJECT: base.replace('http:', 'https:'),
    NODE_ENV: 'test',
    PUSH_ORIGIN: base,
    CRON_SECRET: b64(randomBytes(32)),
    PUSH_CRON_SECRET: b64(randomBytes(32)),
    SUPABASE_JWT_SECRET: secret,
    CORS_ORIGINS: base,
  });
  function session(id) {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const encode = (v) => b64(Buffer.from(JSON.stringify(v)));
    const msg =
      encode({ alg: 'HS256', typ: 'JWT' }) +
      '.' +
      encode({ sub: id, session_id: randomUUID(), exp, aud: 'authenticated' });
    return {
      access_token: msg + '.' + b64(createHmac('sha256', secret).update(msg).digest()),
      refresh_token: randomUUID(),
      expires_at: exp,
      token_type: 'bearer',
      user: { id },
    };
  }
  delete process.env.SUPABASE_URL;
  delete process.env.SENTRY_DSN;
  const localFetch = globalThis.fetch;
  let payload,
    version = 1;
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(url).hostname, 'web.push.apple.com');
    assert.equal(init.redirect, 'error');
    assert.match(init.headers.Authorization, /^vapid /);
    payload = ece
      .decrypt(Buffer.from(init.body), {
        version: 'aes128gcm',
        privateKey: subscription,
        authSecret: auth,
      })
      .toString();
    return new Response('', { status: 201 });
  };
  const listener = (await import('../apps/api/.vercel/output/functions/api.func/index.mjs'))
    .default;
  let failState = false,
    missingKeys = false,
    holdRevoke;
  let revokeGate;
  let delayRevoke = false;
  const service = createServer((req, res) => {
    if (delayRevoke && req.method === 'POST' && req.url === '/push/revoke')
      return revokeGate.then(() => listener(req, res));
    if (missingKeys && req.method === 'POST' && req.url === '/push/state') {
      res.writeHead(503, { 'Access-Control-Allow-Origin': base });
      return res.end(JSON.stringify({ code: 'NOT_CONFIGURED' }));
    }
    if (failState && req.method === 'POST' && req.url === '/push/state') {
      res.writeHead(503, { 'Access-Control-Allow-Origin': base });
      return res.end('{}');
    }
    if (req.url.startsWith('/auth/')) {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': base,
        'Access-Control-Allow-Headers':
          req.headers['access-control-request-headers'] ?? 'authorization',
        'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
      });
      return res.end();
    }

    return listener(req, res);
  }).listen(39198, '127.0.0.1');
  const server = createServer((req, res) => {
    const path = new URL(req.url, base).pathname;
    const file = join(site, extname(path) ? path : 'index.html');
    if (!file.startsWith(site + '/') || !existsSync(file)) return res.writeHead(404).end();
    const type = {
      '.html': 'text/html',
      '.js': 'text/javascript',
      '.css': 'text/css',
      '.webmanifest': 'application/manifest+json',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
    }[extname(file)];
    res.writeHead(200, {
      'Content-Type': type ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(path === '/sw.js' ? read(file, 'utf8') + '\n// revision ' + version : read(file));
  }).listen(38198, '127.0.0.1');
  for (const engine of [chromium, webkit]) {
    const name = engine.name();
    revokeGate = new Promise((resolve) => {
      holdRevoke = resolve;
    });
    delayRevoke = false;
    await sql`delete from push_schedule`;
    console.log(name);
    const browser = await engine.launch({ headless: true });
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      timezoneId: 'Europe/Lisbon',
      ...(name === 'chromium' ? { permissions: ['notifications'] } : {}),
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    let errors = 0;
    page.on('pageerror', () => errors++);
    payload = undefined;
    const id = (k) => page.getByTestId('push-' + k);
    const sessionKey = 'sb-127-auth-token';
    const endpoint = 'https://web.push.apple.com/' + randomUUID();
    await page.addInitScript(
      ({ sessionKey, login, endpoint, keys }) => {
        if (!sessionStorage.started) {
          localStorage.setItem(sessionKey, JSON.stringify(login));
          sessionStorage.started = 'yes';
        }
        Object.defineProperty(navigator, 'onLine', {
          get: () => sessionStorage.mode !== 'offline',
        });
        if (sessionStorage.mode === 'install')
          Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' });
        Object.defineProperty(window, 'PushManager', {
          value: sessionStorage.mode === 'unsupported' ? undefined : class {},
        });
        Object.defineProperty(window, 'Notification', {
          value: class {
            static get permission() {
              return sessionStorage.mode === 'denied'
                ? 'denied'
                : localStorage.permission || 'default';
            }
            static async requestPermission() {
              sessionStorage.asked = 'yes';
              if (sessionStorage.mode === 'dismissed') return 'default';
              return (localStorage.permission = 'granted');
            }
          },
        });
        const sub = {
          endpoint,
          options: {},
          toJSON() {
            return { endpoint, keys };
          },
          async unsubscribe() {
            delete localStorage.sub;
            return true;
          },
        };
        Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', {
          get: () => ({
            async getSubscription() {
              return localStorage.sub ? sub : null;
            },
            async subscribe(options) {
              if (!options.userVisibleOnly || !options.applicationServerKey) throw Error();
              localStorage.sub = 'yes';
              return sub;
            },
          }),
        });
      },
      {
        sessionKey,
        login: session(user),
        endpoint,
        keys: { auth: b64(auth), p256dh: b64(subscription.getPublicKey()) },
      },
    );
    try {
      await page.goto(base + '/settings');
      await page.getByTestId('settings-notifications').click();
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      await id('enabled').waitFor();
      for (const mode of ['install', 'unsupported', 'denied', 'offline', 'enabled']) {
        await page.evaluate((m) => (sessionStorage.mode = m), mode);
        await page.reload();
        await id(mode).waitFor();
        console.log('state', mode);
      }
      assert.equal(await page.evaluate(() => !!sessionStorage.asked), false);
      const retry = page.getByRole('button', { name: 'Повторить', exact: true });
      await page.evaluate(() => (sessionStorage.mode = 'dismissed'));
      await id('enabled').click();
      await id('dismissed').waitFor();
      assert.equal(await page.evaluate(() => !!localStorage.sub), false);
      failState = true;
      await retry.click();
      await id('failed').waitFor();
      failState = false;
      await page.evaluate(() => (sessionStorage.mode = 'enabled'));
      await retry.click();
      await id('enabled').waitFor();
      console.log('dismissed and API unavailable, then retry', name);
      await id('paused').waitFor();
      missingKeys = true;
      await page.reload();
      await id('unavailable').waitFor();
      assert.equal(await retry.count(), 0);
      missingKeys = false;
      await page.reload();
      await id('paused').waitFor();
      console.log('no keys and no scheduler', name);
      await id('enabled').click();
      await id('test').waitFor();
      await id('paused').waitFor();
      assert.match(await id('hour').innerText(), /10:00/);
      assert.equal(await id('details').getAttribute('aria-checked'), 'false');
      for (const key of ['expenses', 'payday', 'balances', 'details']) {
        const prior = await id(key).getAttribute('aria-checked');
        await id(key).focus();
        await page.keyboard.press('Space');
        await page.waitForFunction(
          ([k, p]) =>
            document.querySelector('[data-testid=push-' + k + ']')?.getAttribute('aria-checked') !==
            p,
          [key, prior],
        );
        assert.ok(await id(key).evaluate((el) => el === document.activeElement));
        await id(key).focus();
        await page.keyboard.press('Space');
        await page.waitForFunction(
          ([k, p]) =>
            document.querySelector('[data-testid=push-' + k + ']')?.getAttribute('aria-checked') ===
            p,
          [key, prior],
        );
        assert.ok(await id(key).evaluate((el) => el === document.activeElement));
      }
      console.log('keyboard retained focus', name);
      await id('hour').click();
      await page.getByRole('option', { name: '12:00', exact: true }).click();
      await page.waitForFunction(() =>
        document.querySelector('[data-testid=push-hour]')?.textContent.includes('12:00'),
      );
      for (const theme of ['light', 'dark']) {
        await page.evaluate((t) => {
          document.documentElement.dataset.theme = t;
        }, theme);
        for (const width of [320, 360, 390, 1440]) {
          await page.setViewportSize({
            width,
            height: width === 320 ? 568 : width === 1440 ? 900 : 844,
          });
          await page.evaluate(() => document.fonts.ready.then(() => scrollTo(0, 0)));
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            true,
          );
          if (width === 320 || width === 390) {
            const fits = await page.evaluate(() => {
              const root = document.documentElement;
              root.style.fontSize = '200%';
              const labels = [...document.querySelectorAll('span[id^="push-"]')];
              const whole =
                labels.length >= 6 &&
                labels.every((label) => {
                  const text = label.firstChild;
                  return [...text.textContent.matchAll(/\S+/gu)].every(([word], i, all) => {
                    const start = all[i].index,
                      range = new Range();
                    range.setStart(text, start);
                    range.setEnd(text, start + word.length);
                    return range.getClientRects().length === 1;
                  });
                });
              const fits = root.scrollWidth <= innerWidth && whole;
              root.style.removeProperty('font-size');
              return fits;
            });
            assert.ok(fits);
          }
          if (process.env.PUSH_SCREENSHOTS) {
            if (width === 320) await page.setViewportSize({ width, height: 1000 });
            await page.screenshot({
              path: join(process.env.PUSH_SCREENSHOTS, name + '-' + width + '-' + theme + '.png'),
              fullPage: true,
              animations: 'disabled',
            });
          }
        }
      }
      await page.setViewportSize({ width: 390, height: 844 });
      const sendTest = async (result) => {
        await id('test').focus();
        await page.keyboard.press('Enter');
        await id(result).waitFor();
        assert.ok(await id('test').evaluate((button) => button === document.activeElement));
      };
      await sendTest('sent');
      assert.ok(JSON.parse(payload).notification.body === 'Уведомления работают');
      assert.equal(JSON.parse(payload).notification.navigate, base + '/settings/notifications');
      console.log('decrypted', name);
      await sendTest('testFailed');
      await retry.click();
      await id('testFailed').waitFor({ state: 'detached' });
      await page.locator('section[aria-busy=false] [data-testid=push-test]').waitFor();
      console.log('test button retained focus after success and rate limit', name);
      // The scheduled job operates on a whole database. Only run it on this isolated fixture.
      assert.equal((await sql`select id from push_subscriptions where user_id<>${user}`).length, 0);
      await sql`update push_subscriptions set preferences=preferences || jsonb_build_object('hour',extract(hour from now() at time zone 'UTC')::int,'zone','UTC') where user_id=${user}`;
      const stamp = String(Math.floor(Date.now() / 1000));
      const proof = createHmac('sha256', process.env.PUSH_CRON_SECRET)
        .update('POST /jobs/push ' + stamp)
        .digest('hex');
      const run = async () =>
        localFetch('http://127.0.0.1:39198/jobs/push', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + stamp + '.' + proof },
        }).then((r) => r.json());
      assert.deepEqual(await run(), { sent: 1, failed: 0 });
      assert.deepEqual(await run(), { sent: 0, failed: 0 });
      assert.ok(JSON.parse(payload).notification.body.includes('Обновите остатки'));
      assert.ok(!/Paper|Pocket|Trees|EUR/.test(payload));
      await sql`update push_subscriptions set preferences=jsonb_set(preferences,'{hour}','12') where user_id=${user}`;
      await page.reload();
      await id('test').waitFor();
      assert.equal(await id('paused').count(), 0);
      console.log('schedule active after a completed run, timezone repaired', name);
      console.log('scheduled push and replay', name);
      if (engine === chromium) {
        const cdp = await ctx.newCDPSession(page);
        let registrationId;
        cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
          registrationId =
            e.registrations.find((r) => r.scopeURL === base + '/')?.registrationId ??
            registrationId;
        });
        await cdp.send('ServiceWorker.enable');
        await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
        await cdp.send('ServiceWorker.deliverPushMessage', {
          origin: base,
          registrationId,
          data: payload,
        });
        await page.waitForFunction(async () =>
          (await (await navigator.serviceWorker.ready).getNotifications()).some((n) =>
            n.body.includes('Обновите остатки'),
          ),
        );
        console.log('real SW visible notification');
        await cdp.send('ServiceWorker.deliverPushMessage', {
          origin: base,
          registrationId,
          data: 'invalid',
        });
        await page.waitForFunction(async () =>
          (await (await navigator.serviceWorker.ready).getNotifications()).some(
            (n) => n.title === 'Magermoney' && !n.body && n.data.navigate === '/',
          ),
        );
        console.log('unreadable message still visible');
        version++;
        await page.evaluate(async () => {
          const r = await navigator.serviceWorker.ready;
          await r.update();
          await new Promise((resolve, reject) => {
            const limit = setTimeout(() => reject(Error('worker update timed out')), 15000);
            navigator.serviceWorker.addEventListener(
              'controllerchange',
              () => {
                clearTimeout(limit);
                resolve();
              },
              { once: true },
            );
            const apply = () => r.waiting?.postMessage({ type: 'SKIP_WAITING' });
            r.installing?.addEventListener('statechange', apply);
            apply();
          });
        });
        await page.reload();
        await id('test').waitFor();
        assert.match(await id('hour').innerText(), /12:00/);
        console.log('update kept subscription');
        await ctx.setOffline(true);
        await page.reload();
        await page.getByTestId('page-title').first().waitFor();
        await ctx.setOffline(false);
        await page.reload();
        await id('test').waitFor();
        console.log('offline shell');
      }
      await sql`delete from push_subscriptions where user_id=${user}`;
      await page.goto(base + '/settings');
      await page.waitForFunction(
        () => !localStorage.sub && !localStorage['mm:notifications:cancel'],
      );
      await page.getByTestId('settings-notifications').click();
      await id('lost').waitFor();
      assert.match(await id('lost').innerText(), /отключились.*включите их снова/i);
      assert.equal(await id('enabled').getAttribute('aria-checked'), 'false');
      await id('enabled').click();
      await id('test').waitFor();
      assert.equal(await id('lost').count(), 0);
      await id('enabled').click();
      await page.waitForFunction(
        () => !localStorage.sub && !localStorage['mm:notifications:cancel'],
      );
      await page.reload();
      await page.locator('section[aria-busy=false] [data-testid=push-enabled]').waitFor();
      assert.equal(await id('lost').count(), 0);
      console.log('lost subscription explained only after server removal', name);
      await page.goto(base + '/plan/expenses/' + expense + '/edit');
      await page.getByTestId('expense-name').waitFor();
      const field = page.getByTestId('expense-name').locator('input');
      await field.fill('Unfinished');
      // Observe the router call itself. A lazy route may leave the URL unchanged
      // for a while even when an action has already bypassed a guard.
      const action = (path) =>
        page.evaluate(async (path) => {
          const router = document.querySelector('#app').__vue_app__.config.globalProperties.$router;
          const original = router.push;
          const requested = [];
          router.push = (to) => {
            requested.push(to);
            return original.call(router, to);
          };
          try {
            navigator.serviceWorker.dispatchEvent(
              new MessageEvent('message', { data: { type: 'push-action', path } }),
            );
            await new Promise(requestAnimationFrame);
            return requested;
          } finally {
            router.push = original;
          }
        }, path);
      assert.deepEqual(await action('/settings/notifications'), ['/settings/notifications']);
      await page.getByTestId('form-stay').click();
      assert.equal(await field.inputValue(), 'Unfinished');
      await page.getByTestId('form-stay').waitFor({ state: 'detached' });
      await action('/settings/notifications');
      await page.getByTestId('form-leave').click();
      await id('enabled').waitFor();
      console.log('expense action and draft protected in open window');
      const lockChunk = readdirSync(join(site, 'assets')).find(
        (n) => n.endsWith('.js') && read(join(site, 'assets', n), 'utf8').includes('PBKDF2'),
      );
      const lock = async (action) =>
        page.evaluate(
          async ({ lockChunk, action }) => {
            const provides = document.querySelector('#app').__vue_app__._context.provides;
            const privacy =
              provides[
                Object.getOwnPropertySymbols(provides).find((s) => s.description === 'privacy')
              ];
            const mod = await import('/assets/' + lockChunk);
            const lock = [mod, ...Object.values(mod)]
              .find((x) => x?.createDeviceLock)
              .createDeviceLock(privacy);
            return (await lock[action]('135790', '135790')).isOk();
          },
          { lockChunk, action },
        );
      assert.ok(await lock('enroll'));
      await page.goto(base + '/accounts?old=1');
      await page.locator('[data-slot=lock-screen]').waitFor();
      assert.equal(await page.getByTestId('balance-skip').count(), 0);
      assert.ok(await lock('unlock'));
      console.log('PIN before balances');
      await page.getByTestId('balance-skip').waitFor();
      console.log('balance action');
      await page.goto(base + '/settings');
      await page.locator('[data-slot=lock-screen]').waitFor();
      assert.deepEqual(await action('/accounts?old=1'), []);
      assert.equal(page.url(), base + '/settings');
      assert.equal(await page.getByTestId('balance-skip').count(), 0);
      assert.ok(await lock('unlock'));
      await page.getByTestId('balance-skip').waitFor();
      console.log('open window waited for PIN before acting', name);
      assert.ok(await lock('disable'));
      await page.goto(base + '/plan/income/' + source + '?record=1');
      await page.getByTestId('inflow-form').waitFor();
      console.log('inflow action');
      const amount = page.getByTestId('inflow-form').locator('input[inputmode=decimal]').first();
      await amount.fill('77');
      const sheetUrl = page.url();
      assert.deepEqual(await action('/accounts?old=1'), []);
      assert.equal(page.url(), sheetUrl);
      assert.equal(await amount.inputValue(), '77');
      console.log('open sheet retained its input', name);
      await page.waitForLoadState('networkidle');
      await page.goto(base + '/settings');
      await page.getByTestId('settings-hide-amounts').click();
      await page.waitForFunction(
        () =>
          document
            .querySelector('[data-testid=settings-hide-amounts]')
            ?.getAttribute('aria-checked') === 'true',
      );
      await action('/plan/income/' + source + '?record=1');
      await page.getByTestId('reveal-amounts').waitFor();
      assert.equal(await page.getByTestId('inflow-form').count(), 0);
      await page.getByRole('button', { name: 'Показать', exact: true }).click();
      await page.getByTestId('inflow-form').waitFor();
      console.log('hidden amounts require permission before inflow');
      await page.waitForLoadState('networkidle');
      await page.goto(base + '/settings/notifications');
      await id('enabled').click();
      await id('test').waitFor();
      await page.evaluate(
        ([k, v]) => localStorage.setItem(k, JSON.stringify(v)),
        [sessionKey, session(other)],
      );
      await page.goto(base + '/settings');
      await page.waitForFunction(
        () => !localStorage.sub && !localStorage['mm:notifications:cancel'],
      );
      assert.equal((await sql`select id from push_subscriptions where user_id=${user}`).length, 0);
      console.log('account change');
      // Let the new account's shell reads settle before unloading that document.
      await page.waitForLoadState('networkidle');
      await page.goto(base + '/settings/notifications');
      await id('enabled').click();
      await id('test').waitFor();
      await page.waitForLoadState('networkidle');
      await page.goto(base + '/settings');
      await page.waitForLoadState('networkidle');
      delayRevoke = true;
      await page.getByTestId('settings-sign-out').click();
      await page.waitForURL('**/sign-in', { timeout: 4500 });
      assert.equal((await sql`select id from push_subscriptions where user_id=${other}`).length, 1);
      delayRevoke = false;
      holdRevoke();
      await page.waitForFunction(() => !localStorage['mm:notifications:cancel']);
      console.log('remote cancellation completed after signout', name);
      assert.equal(
        await page.evaluate(() => !!localStorage.sub || !!localStorage['mm:notifications']),
        false,
      );
      assert.equal((await sql`select id from push_subscriptions where user_id=${other}`).length, 0);
      console.log('signout', name);
      assert.equal(errors, 0);
    } catch (err) {
      console.error(
        'stage failure',
        err.name,
        err.stack?.split('\n').find((line) => line.includes('check-push.mjs:')),
      );

      process.exitCode = 1;
      break;
    } finally {
      await browser.close();
    }
  }
  service.close();
  server.close();
} finally {
  await sql`delete from auth.users where id in (${user},${other})`;
  await sql.end();
}
process.exit(process.exitCode ?? 0);
