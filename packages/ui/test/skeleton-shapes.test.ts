import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { SkeletonFields, SkeletonHead, SkeletonRows } from '../src/index.js';

/** What stands in for a block says nothing by itself: the block it is waiting for will. */
describe('the shapes of what is on its way', () => {
  it.each([
    ['rows', SkeletonRows],
    ['a figure', SkeletonHead],
    ['fields', SkeletonFields],
  ])('%s are out of the way of a screen reader', (_, shape) => {
    const w = mount(shape as never);
    expect(w.attributes('aria-hidden')).toBe('true');
    expect(w.text()).toBe('');
    expect(w.findAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
  });

  it('draws as many rows as asked, each with what its rows begin with', () => {
    const bars = (props: object) =>
      mount(SkeletonRows, { props }).findAll('[data-slot="skeleton"]').length;
    expect(bars({ rows: 1 })).toBe(3);
    expect(bars({ rows: 2, lead: 'disc' })).toBe(8);
    expect(bars({ rows: 1, title: true })).toBe(4);
  });

  it('stands in a card where the rows will, and on the page where they will not', () => {
    expect(mount(SkeletonRows).find('.bg-surface').exists()).toBe(true);
    expect(
      mount(SkeletonRows, { props: { plain: true } })
        .find('.bg-surface')
        .exists(),
    ).toBe(false);
  });
});
