import { describe, expect, it } from 'vitest';
import { NAV, backTarget, isCurrent } from '../src/shared/layout/nav.js';

describe('the fifth tab', () => {
  it('sits between Plan and Settings', () => {
    expect(NAV.map((i) => i.key)).toEqual(['home', 'accounts', 'plan', 'goals', 'settings']);
  });

  it('stays lit on a goal and on an asset', () => {
    const goals = NAV.find((i) => i.key === 'goals')!;
    expect(isCurrent(goals, '/goals')).toBe(true);
    expect(isCurrent(goals, '/goals/abc')).toBe(true);
    expect(isCurrent(goals, '/assets/abc')).toBe(true);
    expect(isCurrent(goals, '/plan')).toBe(false);
  });

  /* A direct link has no screen behind it, so the way back has to name the segment itself. */
  it('sends the back button to the segment the screen belongs to', () => {
    expect(backTarget('/assets/abc')).toBe('/goals?tab=assets');
    expect(backTarget('/assets/new')).toBe('/goals?tab=assets');
    expect(backTarget('/goals/abc')).toBe('/goals');
    expect(backTarget('/plan/expenses/abc/edit')).toBe('/plan?tab=expenses');
    expect(backTarget('/plan/budgets/abc/edit')).toBe('/plan?tab=budgets');
    expect(backTarget('/plan/budgets/new')).toBe('/plan?tab=budgets');
  });

  it('sends the back button of a section itself home, never to where it already is', () => {
    expect(backTarget('/settings')).toBe('/');
    expect(backTarget('/settings/currencies')).toBe('/settings');
  });
});
