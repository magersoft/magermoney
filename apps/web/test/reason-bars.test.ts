import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { ReasonBars } from '@/shared/relief';

const device = () =>
  (window as unknown as { happyDOM: { settings: { device: { prefersReducedMotion: string } } } })
    .happyDOM.settings.device;

let frames: FrameRequestCallback[] = [];
const nextFrame = async () => {
  for (const run of frames.splice(0)) run(0);
  await nextTick();
};

const bars = (arrive: boolean) => {
  const wrapper = mount(ReasonBars, {
    props: {
      arrive,
      reasons: [{ id: 'saved', label: 'Saved', at: 0.5, tint: { l: 0.5, c: 0.1, h: 200 } }],
      scale: { less: '-1', zero: '0', more: '1' },
    },
  });
  return () => wrapper.get<HTMLElement>('[data-slot="reason-bar"]').element.style.transform;
};

describe('the bars of the reasons', () => {
  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    device().prefersReducedMotion = 'no-preference';
  });

  it('come out of zero once, after a month was closed', async () => {
    const at = bars(true);
    expect(at()).toBe('scaleX(0)');
    await nextFrame();
    await nextFrame();
    expect(at()).toBe('scaleX(0.25)');
  });

  it('stand at their values when nothing has just happened', () => {
    expect(bars(false)()).toBe('scaleX(0.25)');
  });

  /* Without the way there, starting from zero is a bar that blinks. */
  it('stand at their values at once under reduced motion', () => {
    device().prefersReducedMotion = 'reduce';
    expect(bars(true)()).toBe('scaleX(0.25)');
  });
});
