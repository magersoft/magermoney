import { describe, expect, it } from 'vitest';
import { canonicalJson, fingerprint } from '../src/shared/idempotency/once.js';

describe('the fingerprint of a create', () => {
  it('does not depend on the order the body lists its fields in', () => {
    expect(fingerprint('POST', '/transfers', { amountSent: '70', note: { a: 1, b: [2, 3] } })).toBe(
      fingerprint('post', '/transfers', { note: { b: [2, 3], a: 1 }, amountSent: '70' }),
    );
  });

  it('ignores fields that are absent rather than null', () => {
    expect(canonicalJson({ amount: '1', note: undefined })).toBe(canonicalJson({ amount: '1' }));
    expect(canonicalJson({ amount: '1', note: null })).not.toBe(canonicalJson({ amount: '1' }));
  });

  it('tells apart the same body sent to another account', () => {
    expect(fingerprint('POST', '/accounts/a/balances', { amount: '1' })).not.toBe(
      fingerprint('POST', '/accounts/b/balances', { amount: '1' }),
    );
  });

  it('tells apart amounts that differ only in their decimal places', () => {
    expect(fingerprint('POST', '/inflows', { amount: '1.0' })).not.toBe(
      fingerprint('POST', '/inflows', { amount: '1' }),
    );
  });
});
