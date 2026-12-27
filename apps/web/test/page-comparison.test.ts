import { mount } from '@vue/test-utils';
import { Motion } from 'motion-v';
import { fadeUp } from '@magermoney/ui';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { h, type Component, type CSSProperties } from 'vue';
import { page, screen, settled, stillClock, wholePage } from './fixtures/hidden-amounts';

/** What the tests of hidden amounts rely on: a page that gives an amount away is a different page. */
const drawn = (style: CSSProperties) =>
  mount(() => h('ul', [h('li', { style }, '••••')]), { attachTo: document.body });

afterEach(() => document.body.replaceChildren());

describe('two pages are told apart', () => {
  it.each([
    ['opacity alone', { opacity: 0.9 }, { opacity: 0.5 }],
    ['opacity at its ends', { opacity: 1 }, { opacity: 0 }],
    [
      'opacity beside a transform at rest',
      { opacity: 0.9, transform: 'none' },
      { opacity: 0.5, transform: 'none' },
    ],
    [
      'opacity beside a shift',
      { opacity: 1, transform: 'translateY(0px)' },
      { opacity: 1, transform: 'translateY(8px)' },
    ],
    ['width', { width: '40%' }, { width: '60%' }],
  ])('by %s', (_, more, less) => {
    stillClock();
    const seen = [more, less].map((style) => {
      const row = drawn(style);
      const all = [page(row), screen(), wholePage()];
      row.unmount();
      return all;
    });
    for (const [i, one] of seen[0]!.entries()) expect(one).not.toBe(seen[1]![i]);
  });

  it('not by how far a block has come in: it is in its place before any frame', async () => {
    stillClock();
    vi.stubGlobal('requestAnimationFrame', () => 0);
    onTestFinished(() => void vi.unstubAllGlobals());
    const wrapper = mount(() => h(Motion as Component, fadeUp, () => '••••'), {
      attachTo: document.body,
    });
    await settled();
    expect(wholePage()).toContain('style="opacity: 1; transform: translateY(0px);"');
    wrapper.unmount();
  });
});
