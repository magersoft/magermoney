import { afterEach, expect, it, vi } from 'vitest';
import { thisTabInBrowser } from '../src/shared/api/tabs.js';

// The queue opens a channel before the privacy provider is even installed.
// Session startup subscribes to sign-out before any private content is mounted.
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each(['open', 'send'])(
  'continues startup if all browser channels fail to %s',
  async (failure) => {
    vi.stubGlobal(
      'BroadcastChannel',
      class extends EventTarget {
        constructor() {
          super();
          if (failure === 'open') throw new Error('unavailable');
        }
        postMessage() {
          throw new Error('unavailable');
        }
      },
    );
    vi.stubGlobal('navigator', { locks: { request: async () => undefined } });
    const signOut = await import('../src/modules/auth/infrastructure/sign-out-channel.js');
    expect.soft(() => signOut.onSignOutElsewhere(() => undefined)).not.toThrow();
    expect.soft(() => signOut.announceSignOut()).not.toThrow();
    const tab = thisTabInBrowser();
    try {
      tab?.signals.post();
    } finally {
      tab?.close();
    }
  },
);
