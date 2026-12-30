import { afterEach, expect, it, vi } from 'vitest';
import { DOMWrapper, enableAutoUnmount } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import SpendSheet from '@/modules/plan/ui/SpendSheet.vue';
import { CREATE_INFLOW_KEY } from '@/modules/income/offline';
import { CREATE_TRANSFER_KEY } from '@/modules/transfers/offline';
import { CREATE_SPEND_KEY } from '@/modules/spends/offline';
import { stillClock } from './fixtures/hidden-amounts';
import { mountAt } from './fixtures/income-mount';
import { budgetWorld, CARD, cardDto, spendId } from './fixtures/spends';

enableAutoUnmount(afterEach);

const second = spendId(92);
it.each([
  [CREATE_SPEND_KEY, { accountId: CARD, way: 'debit' }, 'Обновляем остаток после прошлой траты'],
  [CREATE_INFLOW_KEY, { accountId: CARD }, 'Обновляем остаток'],
  [CREATE_TRANSFER_KEY, { fromAccountId: CARD, toAccountId: second }, 'Обновляем остаток'],
  [CREATE_TRANSFER_KEY, { fromAccountId: second, toAccountId: CARD }, 'Обновляем остаток'],
] as const)(
  'only holds the affected account for ten seconds after %j %j',
  async (mutationKey, input, reason) => {
    vi.useFakeTimers();
    stillClock(new Date('2026-12-30T12:00:00Z'));
    const other = spendId(91);
    const { fetch } = budgetWorld({ accounts: [cardDto(), cardDto({ id: other, name: 'Запас' })] });
    const client = new QueryClient();
    const hold = Promise.withResolvers<void>();
    const first = client
      .getMutationCache()
      .build(client, {
        mutationKey,
        mutationFn: () => hold.promise,
      })
      .execute({ input, idempotencyKey: 'first' });
    try {
      await vi.advanceTimersByTimeAsync(1000);
      await mountAt(SpendSheet, '/plan', fetch, { props: { open: true } }, false, client);
      await vi.advanceTimersByTimeAsync(0);
      const sheet = new DOMWrapper(document.body).get('[data-testid="spend-form"]');
      const account = sheet.get('[data-testid="spend-account"] select');
      const save = sheet.get<HTMLButtonElement>('[data-slot="quick-action-confirm"]');

      await account.setValue(CARD);
      expect(save.element.disabled).toBe(true);
      await account.setValue(other);
      expect(save.element.disabled).toBe(false);
      expect(save.attributes('aria-describedby')).toBeUndefined();
      expect(sheet.text()).not.toContain(reason);
      await vi.advanceTimersByTimeAsync(8999);
      await account.setValue(CARD);
      expect(save.element.disabled).toBe(true);
      expect(document.getElementById(save.attributes('aria-describedby')!)?.textContent).toBe(
        reason,
      );
      await vi.advanceTimersByTimeAsync(1);
      expect(save.element.disabled).toBe(false);
      expect(sheet.text()).not.toContain(reason);
    } finally {
      hold.resolve();
      await first;
    }
  },
);
