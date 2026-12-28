import type { Browser, BrowserContext, Page } from '@playwright/test';

/** Under this name the reporter prints that the browser lost a page, and not the app. */
export const BROWSER_DEATH = 'browser-death';

type Told = { type: string; description?: string }[];

/**
 * A page whose process died answers like one that hangs, so the log has to tell
 * them apart. The number is the order the test opened its pages in: an address
 * can hold a token, and the log of CI is public.
 */
function counted(told: Told) {
  let opened = 0;
  const page = (page: Page) => {
    const description = `page ${++opened}`;
    page.on('crash', () => void told.push({ type: BROWSER_DEATH, description }));
  };
  return (context: BrowserContext) => {
    context.pages().forEach(page);
    context.on('page', page);
  };
}

/** Every context the test opens. The browser outlives the test, so the answer ends the watch. */
export function watchBrowser(browser: Browser, told: Told) {
  const context = counted(told);
  browser.on('context', context);
  return () => void browser.off('context', context);
}

/** For a context with a browser of its own, which `launchPersistentContext` starts. */
export const watchContext = (context: BrowserContext, told: Told) => counted(told)(context);
