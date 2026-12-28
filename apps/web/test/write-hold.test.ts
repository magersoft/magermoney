import { mount } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { lateAnswers } from '../src/shared/api/late-answers.js';
import { clearClientCaches } from '../src/shared/cache/client-caches.js';
import { useWriteHold } from '../src/shared/forms/use-write-hold.js';

const { toast } = vi.hoisted(() => ({ toast: { dismiss: vi.fn() } }));
vi.mock('@magermoney/ui', () => ({ useToast: () => ({ toast }) }));

const open = ref(true);
function holdOf() {
  return sheetOf().hold;
}
function sheetOf() {
  open.value = true;
  let hold!: ReturnType<typeof useWriteHold>;
  const sheet = mount({
    setup() {
      hold = useWriteHold('goal', () => open.value);
      return () => null;
    },
  });
  return { hold, unmount: () => sheet.unmount() };
}
/** Another kind of operation is looked at, and this one come back to. */
async function awayAndBack() {
  open.value = false;
  await nextTick();
  open.value = true;
  await nextTick();
}

describe('a button held from its press', () => {
  it('is still held when the person comes back while the write is on its way', async () => {
    const hold = holdOf();
    hold.take();
    await awayAndBack();
    expect(hold.held.value).toBe(true);
    expect(hold.take()).toBeUndefined();
  });

  it('is free after a failure, wherever the person was by then', async () => {
    const hold = holdOf();
    const letGo = hold.take()!;
    open.value = false;
    letGo();
    open.value = true;
    await nextTick();
    expect(hold.held.value).toBe(false);
  });

  it('takes away what a sheet closed since has said of its failure', () => {
    const before = holdOf();
    before.take()!();
    before.told('before');
    toast.dismiss.mockClear();
    holdOf().take();
    expect(toast.dismiss).toHaveBeenCalledWith('before');
  });

  it('is held until the sheet has gone, and free for the next record', async () => {
    const hold = holdOf();
    hold.take();
    hold.done();
    expect(hold.held.value).toBe(true);
    await awayAndBack();
    expect(hold.held.value).toBe(false);
  });
});

/* It goes with its screen, and nobody has closed it: what opens it still says so. */
describe('a sheet that is gone before its answer', () => {
  it('leaves the failure to the app, for there is nothing to try again in', () => {
    lateAnswers.value = [];
    const { hold, unmount } = sheetOf();
    hold.take();
    unmount();
    const failure = new Error('refused');
    expect(hold.leftWith(failure)).toBe(true);
    expect(lateAnswers.value).toEqual([{ kind: 'goal', deletes: false, failure }]);
  });

  it('tells it to nobody else', async () => {
    lateAnswers.value = [];
    const { hold, unmount } = sheetOf();
    hold.take();
    unmount();
    await clearClientCaches();
    expect(hold.leftWith(new Error('refused'))).toBe(true);
    expect(lateAnswers.value).toEqual([]);
  });

  it('tells it itself for as long as it is there', () => {
    const { hold } = sheetOf();
    hold.take();
    expect(hold.leftWith(new Error('refused'))).toBe(false);
  });
});
