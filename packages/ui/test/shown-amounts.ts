import { beforeEach } from 'vitest';
import { bindAmountPrivacy } from '../src/lib/amount-privacy';

/* Amounts are hidden until an app says otherwise. Most tests read them. */
beforeEach(() => {
  bindAmountPrivacy({ hidden: () => false, label: () => '', reveal: () => '', ask: () => {} });
});
