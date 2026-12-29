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
