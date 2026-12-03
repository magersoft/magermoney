import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

/**
 * TASK-094, decided by the owner on 2026-12-03: the device remembers the
 * interface language, so a page load starts in it — the sign-in screen, and a
 * cold start whose cached profile is gone (a week away, ADR 0009) or has not
 * arrived yet. Once the profile is known it decides (`interface-language.test.ts`).
 *
 * Each test loads the module afresh, as a page load does: the language is
 * chosen when the one instance the app installs is made, before anything mounts.
 */
async function load() {
  vi.resetModules();
  return import('../src/app/i18n.js');
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.lang = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('the language a page load starts in', () => {
  it('is the one the device remembers, page language included', async () => {
    const { LOCALE_STORAGE_KEY } = await load();
    localStorage.setItem(LOCALE_STORAGE_KEY, 'en');

    const { i18n } = await load();

    expect(i18n.global.locale.value).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('is the one picked before the last load, wherever it was picked', async () => {
    const before = await load();
    expect(before.i18n.global.locale.value).toBe('ru');
    before.i18n.global.locale.value = 'en';
    await nextTick();

    const { i18n } = await load();

    expect(i18n.global.locale.value).toBe('en');
  });

  it('is Russian when the device remembers nothing the app is translated into', async () => {
    const { LOCALE_STORAGE_KEY } = await load();
    for (const kept of [null, 'de', '']) {
      if (kept === null) localStorage.removeItem(LOCALE_STORAGE_KEY);
      else localStorage.setItem(LOCALE_STORAGE_KEY, kept);

      const { i18n } = await load();

      expect(i18n.global.locale.value).toBe('ru');
      expect(document.documentElement.lang).toBe('ru');
    }
  });

  it('is Russian, and the app still starts, when the browser refuses storage', async () => {
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse });

    const { i18n } = await load();
    expect(i18n.global.locale.value).toBe('ru');

    // A switch still works for the session; it is only not remembered.
    i18n.global.locale.value = 'en';
    await nextTick();
    expect(document.documentElement.lang).toBe('en');
  });
});
