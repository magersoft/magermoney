import { expect, it } from 'vitest';
import { knownRoute } from '../src/index.js';

it('takes the pattern of a screen and no address', () => {
  for (const pattern of [
    '/',
    '/accounts/:id/edit',
    '/start/:step?',
    '/accounts/:id/balances/:entryId',
  ])
    expect(knownRoute(pattern)).toBe(pattern);
  for (const address of ['/accounts/7d3c1f0e-5b1a', '/results/2026-12', '/plan?q=x', 'x', '/a b'])
    expect(knownRoute(address)).toBeUndefined();
});
