import { mount } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { useWriteHold } from '../src/shared/forms/use-write-hold.js';

const { toast } = vi.hoisted(() => ({ toast: { dismiss: vi.fn() } }));
vi.mock('@magermoney/ui', () => ({ useToast: () => ({ toast }) }));

const open = ref(true);
function holdOf() {
  open.value = true;
  let hold!: ReturnType<typeof useWriteHold>;
  mount({
    setup() {
      hold = useWriteHold('goal', () => open.value);
      return () => null;
    },
  });
  return hold;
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
