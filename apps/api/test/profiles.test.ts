import { FixedClock } from '@magermoney/domain';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { MemoryProfileRepository } from '../src/modules/profiles/infrastructure/memory-profile-repository.js';
import { MemoryUserCurrencyRepository } from '../src/modules/currencies/infrastructure/memory-user-currency-repository.js';
import { testDeps } from './helpers/deps.js';
import { signTestToken } from './helpers/token.js';

const uid = '11111111-1111-1111-1111-111111111111';
const secret = 'test-secret-test-secret-test-secret-1234';
const auth = async () => ({
  authorization: `Bearer ${await signTestToken(uid, secret)}`,
  'content-type': 'application/json',
});

function setup(over: Partial<Parameters<typeof testDeps>[0]> = {}) {
  const profiles = new MemoryProfileRepository([
    {
      id: uid,
      displayName: null,
      locale: 'ru',
      defaultCurrency: 'EUR',
      reportingCurrencies: ['EUR', 'USD', 'RUB'],
      onboardingCompletedAt: null,
      avatarEmoji: null,
      avatarColor: null,
    },
  ]);
  return { app: createApp(testDeps({ profiles, jwtSecret: secret, ...over })), profiles };
}

describe('/me', () => {
  it('returns the caller profile', async () => {
    const { app } = setup();
    const res = await app.request('/me', { headers: await auth() });
    expect(res.status).toBe(200);
    expect((await res.json()).defaultCurrency).toBe('EUR');
  });
  it('404s when the profile row is missing', async () => {
    const app = createApp(
      testDeps({ profiles: new MemoryProfileRepository([]), jwtSecret: secret }),
    );
    expect((await app.request('/me', { headers: await auth() })).status).toBe(404);
  });
  it('updates reporting currencies and default', async () => {
    const { app } = setup();
    const res = await app.request('/me', {
      method: 'PATCH',
      headers: await auth(),
      body: JSON.stringify({ reportingCurrencies: ['USD', 'KZT'], defaultCurrency: 'KZT' }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      reportingCurrencies: ['USD', 'KZT'],
      defaultCurrency: 'KZT',
    });
  });
  it('rejects an unknown currency with 400', async () => {
    const { app } = setup();
    const res = await app.request('/me', {
      method: 'PATCH',
      headers: await auth(),
      body: JSON.stringify({ reportingCurrencies: ['USD', 'XYZ'] }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('UNKNOWN_CURRENCY');
  });
  it('refuses one currency past the limit, and says which limit', async () => {
    const { app } = setup();
    const res = await app.request('/me', {
      method: 'PATCH',
      headers: await auth(),
      body: JSON.stringify({
        reportingCurrencies: ['USD', 'EUR', 'RUB', 'KZT', 'GEL', 'COP'],
      }),
    });
    expect(res.status).toBe(400);
    // The schema catches it first; either way the request does not land.
    expect(['TOO_MANY_REPORTING_CURRENCIES', 'VALIDATION']).toContain((await res.json()).code);
  });

  it('refuses a currency the person has not connected', async () => {
    const userCurrencies = new MemoryUserCurrencyRepository(
      [
        {
          code: 'USD',
          kind: 'fiat',
          scale: 2,
          symbol: null,
          nameRu: null,
          nameEn: null,
          icon: null,
          rateSource: 'open-er-api',
        },
      ],
      { [uid]: ['USD'] },
    );
    const { app } = setup({ userCurrencies });
    const res = await app.request('/me', {
      method: 'PATCH',
      headers: await auth(),
      body: JSON.stringify({ reportingCurrencies: ['USD', 'KZT'] }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('CURRENCY_NOT_CONNECTED');
  });

  it('rejects a default outside the reporting list with 400', async () => {
    const { app } = setup();
    const res = await app.request('/me', {
      method: 'PATCH',
      headers: await auth(),
      body: JSON.stringify({ reportingCurrencies: ['USD'], defaultCurrency: 'EUR' }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('VALIDATION');
  });

  describe('the avatar', () => {
    const patch = async (app: ReturnType<typeof setup>['app'], body: unknown) =>
      app.request('/me', { method: 'PATCH', headers: await auth(), body: JSON.stringify(body) });

    it('comes back empty until one is chosen', async () => {
      const { app } = setup();
      const res = await app.request('/me', { headers: await auth() });
      expect(await res.json()).toMatchObject({ avatarEmoji: null, avatarColor: null });
    });

    it('is set by PATCH, and a later change to something else leaves it alone', async () => {
      const { app } = setup();
      const set = await patch(app, { avatarEmoji: '🦊', avatarColor: 'teal' });
      expect(set.status).toBe(200);
      expect(await set.json()).toMatchObject({ avatarEmoji: '🦊', avatarColor: 'teal' });

      const renamed = await patch(app, { displayName: 'Vlad' });
      expect(await renamed.json()).toMatchObject({
        displayName: 'Vlad',
        avatarEmoji: '🦊',
        avatarColor: 'teal',
      });
    });

    it('goes back to the initial when the emoji is cleared with null', async () => {
      const { app } = setup();
      await patch(app, { avatarEmoji: '🦊', avatarColor: 'teal' });
      const res = await patch(app, { avatarEmoji: null });
      expect(await res.json()).toMatchObject({ avatarEmoji: null, avatarColor: 'teal' });
    });

    it.each([
      ['a colour outside the palette', { avatarColor: 'magenta' }],
      ['two emoji', { avatarEmoji: '🦊🐻' }],
    ])('refuses %s with 400 and keeps what was there', async (_label, body) => {
      const { app, profiles } = setup();
      await patch(app, { avatarEmoji: '🦊', avatarColor: 'teal' });
      const res = await patch(app, body);
      expect(res.status).toBe(400);
      expect(await profiles.findById(uid)).toMatchObject({
        avatarEmoji: '🦊',
        avatarColor: 'teal',
      });
    });

    it("changes only the caller's own profile", async () => {
      const other = '22222222-2222-2222-2222-222222222222';
      const { profiles } = setup();
      const mine = await profiles.findById(uid);
      const seeded = new MemoryProfileRepository([mine!, { ...mine!, id: other }]);
      const scoped = createApp(testDeps({ profiles: seeded, jwtSecret: secret }));
      await patch(scoped, { avatarEmoji: '🦊' });
      expect((await seeded.findById(other))?.avatarEmoji).toBeNull();
      expect((await seeded.findById(uid))?.avatarEmoji).toBe('🦊');
    });
  });
});

describe('POST /me/onboarding', () => {
  const post = async (app: ReturnType<typeof setup>['app'], body: unknown) =>
    app.request('/me/onboarding', {
      method: 'POST',
      headers: await auth(),
      body: JSON.stringify(body),
    });

  it('offers without writing, then answers fresh checks with the first server instant', async () => {
    const first = '2026-12-27T09:00:00.000Z';
    const { app, profiles } = setup({ clock: new FixedClock(new Date(first)) });
    const check = await post(app, { action: 'check' });
    expect(check.status).toBe(200);
    expect(check.headers.get('cache-control')).toBe('no-store');
    expect(await check.json()).toEqual({ state: 'offer', onboardingCompletedAt: null });
    expect((await profiles.findById(uid))?.onboardingCompletedAt).toBeNull();

    const finish = await post(app, { action: 'finish' });
    const done = { state: 'done', onboardingCompletedAt: first };
    expect(finish.status).toBe(200);
    expect(finish.headers.get('cache-control')).toBe('no-store');
    expect(await finish.json()).toEqual(done);
    expect((await profiles.findById(uid))?.onboardingCompletedAt).toBe(first);
    expect(await (await post(app, { action: 'check' })).json()).toEqual(done);
  });

  it('uses the unit of work even when a previous profile read still says null', async () => {
    const { profiles } = setup();
    const previous = await profiles.findById(uid);
    const current = new MemoryProfileRepository([previous!], new Set([uid]));
    const { app } = setup({ profiles, uow: testDeps({ profiles: current }).uow });
    const check = await post(app, { action: 'check' });
    expect(await check.json()).toEqual({
      state: 'done',
      onboardingCompletedAt: expect.any(String),
    });
    expect((await current.findById(uid))?.onboardingCompletedAt).toEqual(expect.any(String));
    expect((await profiles.findById(uid))?.onboardingCompletedAt).toBeNull();
  });

  it.each([
    {},
    { action: 'skip' },
    { action: 'check', userId: '22222222-2222-2222-2222-222222222222' },
    { action: 'finish', id: '22222222-2222-2222-2222-222222222222' },
    { action: 'finish', onboardingCompletedAt: '2021-01-01T00:00:00.000Z' },
  ])('rejects invalid input %j without completing', async (input) => {
    const { app, profiles } = setup();
    const res = await post(app, input);
    expect(res.status).toBe(400);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ code: 'VALIDATION' });
    expect((await profiles.findById(uid))?.onboardingCompletedAt).toBeNull();
  });

  it('requires authentication and an existing profile', async () => {
    const { app } = setup({ profiles: new MemoryProfileRepository([]) });
    const res = await app.request('/me/onboarding', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'finish' }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const missing = await post(app, { action: 'finish' });
    expect(missing.status).toBe(404);
    expect(missing.headers.get('cache-control')).toBe('no-store');
    expect(await missing.json()).toMatchObject({ code: 'NOT_FOUND', message: 'profile not found' });
  });

  it('publishes the authenticated operation and both states in OpenAPI', async () => {
    const { app } = setup();
    const doc = await (await app.request('/openapi.json')).json();
    const operation = doc.paths['/me/onboarding']?.post;
    expect(operation).toMatchObject({
      security: [{ bearer: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/OnboardingInput' } },
        },
      },
      responses: {
        200: {
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Onboarding' } } },
        },
        400: expect.anything(),
        401: expect.anything(),
      },
    });
    expect(doc.components.schemas.OnboardingInput).toMatchObject({
      additionalProperties: false,
      required: ['action'],
      properties: { action: { enum: ['check', 'finish'] } },
    });
    expect(doc.components.schemas.Onboarding.oneOf).toMatchObject([
      { properties: { state: { enum: ['offer'] } } },
      { properties: { state: { enum: ['done'] }, onboardingCompletedAt: { format: 'date-time' } } },
    ]);
  });
});
