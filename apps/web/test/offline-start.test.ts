import { onlineManager } from '@tanstack/vue-query';
import { expect, it, vi } from 'vitest';

it('starts the queue offline even when the new document received no offline event', async () => {
  const connection = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  try {
    onlineManager.setOnline(true);
    await import('../src/app/query.js');
    expect(onlineManager.isOnline()).toBe(false);
  } finally {
    connection.mockRestore();
    onlineManager.setOnline(true);
  }
});
