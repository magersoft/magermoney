import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import AccountKindMark from '../src/components/account-card/AccountKindMark.vue';

import { BANK_FILLS } from '../src/components/account-card/bank-fills';
describe('AccountKindMark', () => {
  it('draws six distinct symbols in the colour of the account', () => {
    const kinds = ['bank_account', 'card', 'deposit', 'broker', 'crypto_wallet', 'cash'] as const;
    const marks = kinds.map((kind) =>
      mount(AccountKindMark, { props: { kind, fill: BANK_FILLS[0] } }),
    );
    expect(new Set(marks.map((m) => m.get('svg').html())).size).toBe(6);
    for (const mark of marks) {
      expect(mark.attributes('style')).toContain('--mm-card-hue: 242');
      expect(mark.attributes('aria-hidden')).toBe('true');
    }
  });
});
