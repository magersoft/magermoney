import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import { i18n } from '../src/app/i18n';
// As text, through Vite: under happy-dom `import.meta.url` is served over http.
import page from '../index.html?raw';

/*
 * The instance the app installs, not a fresh one: what is under test is that
 * this instance keeps `<html lang>`, and a copy made for the test would prove
 * nothing about it. Nothing here sets `lang` first, so a page that was never
 * given one reads as empty rather than as a lucky "ru".
 */
const html = () => document.documentElement;
/** Read before any test switches it. */
const starting = i18n.global.locale.value;

afterEach(async () => {
  i18n.global.locale.value = starting;
  await nextTick();
});

describe('the page language', () => {
  it('is the interface language from the start', () => {
    expect(html().lang).toBe('ru');
    expect(html().lang).toBe(starting);
  });

  it('follows a switch to English and back', async () => {
    i18n.global.locale.value = 'en';
    await nextTick();
    expect(html().lang).toBe('en');

    i18n.global.locale.value = 'ru';
    await nextTick();
    expect(html().lang).toBe('ru');
  });

  /*
   * Before the script runs, the page has only what index.html says. If that
   * differed from the starting locale, a screen reader on a slow connection
   * would hear the first words in one voice and the rest in another. A device
   * that remembers another language moves `lang` as this module loads, while
   * the page is still empty (`remembered-language.test.ts`).
   */
  it('starts where index.html already stands when the device remembers nothing', () => {
    expect(/<html lang="([^"]+)">/.exec(page)?.[1]).toBe(starting);
  });
});
