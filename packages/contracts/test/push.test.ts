import { expect, it } from 'vitest';
import { PushEndpoint, PushPreferences } from '../src/push.js';
it('allows only direct https service URLs', () => {
  for (const url of [
    'https://web.push.apple.com/Q',
    'https://fcm.googleapis.com/fcm/send/a',
    'https://updates.push.services.mozilla.com/wpush/v2/a',
  ])
    expect(PushEndpoint.safeParse(url).success).toBe(true);
  for (const url of [
    'https://x.push.apple.com.example/a',
    'https://x.push.apple.com@localhost/a',
    'http://web.push.apple.com/a',
    'https://web.push.apple.com:444/a',
    'https://example.org',
    'https://fcm.googleapis.com/other',
    'https://fcm.googleapis.com/fcm/send/../other',
  ])
    expect(PushEndpoint.safeParse(url).success).toBe(false);
  expect(PushPreferences.safeParse({ hour: 24 }).success).toBe(false);
});
it('rejects invalid local times independently of required fields', () => {
  const preferences = {
    balances: true,
    payday: true,
    expenses: true,
    details: false,
    hour: 10,
    locale: 'en',
    zone: 'Asia/Kathmandu',
  };
  expect(PushPreferences.safeParse(preferences).success).toBe(true);
  for (const change of [{ hour: 24 }, { hour: -1 }, { hour: 1.5 }, { zone: 'Not/AZone' }]) {
    expect(PushPreferences.safeParse({ ...preferences, ...change }).success).toBe(false);
  }
});
