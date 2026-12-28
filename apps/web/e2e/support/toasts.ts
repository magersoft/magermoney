import { expect, type Page } from '@playwright/test';

export const toasts = (page: Page) =>
  page.locator('[data-sonner-toast]:not([data-removed="true"])');
// Sonner dismisses the previous notice over two animation frames. The new
// message must arrive, and it must be the only one left when they finish.
export async function expectOnlyToast(page: Page, text: string) {
  await expect(toasts(page).filter({ hasText: text })).toHaveCount(1);
  await expect(toasts(page)).toHaveCount(1);
  await expect(toasts(page)).toContainText(text);
}

// A recorded entry is announced for ten seconds. Require dismissal well
// before it could expire on its own, then wait for the exit animation too.
export async function expectRecordingDismissed(page: Page) {
  await expect(toasts(page)).toHaveCount(0, { timeout: 3000 });
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
}
