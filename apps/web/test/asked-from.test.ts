import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent } from 'vue';
import { InputRow } from '@magermoney/ui';
import { useAskedFrom } from '../src/shared/layout/asked-from.js';

/** A question nobody opened with a button of their own came over a field and is gone (TASK-179). */
const Screen = defineComponent({
  components: { InputRow },
  setup: (_, { expose }) => {
    const from = useAskedFrom();
    expose(from);
    return {};
  },
  template: `<main>
    <h1>Screen</h1>
    <InputRow label="Название" model-value="" />
    <button data-testid="answer">Ok</button>
  </main>`,
});
const pointer = (touch: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: touch && query === '(pointer: coarse)',
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function answered(touch: boolean) {
  pointer(touch);
  const w = mount(Screen, { attachTo: document.body });
  const field = w.get('input').element;
  const from = w.vm as unknown as ReturnType<typeof useAskedFrom>;
  field.focus();
  from.remember();
  w.get<HTMLElement>('[data-testid="answer"]').element.focus();
  const entered = vi.fn();
  field.addEventListener('focus', entered);
  from.goBack();
  return { w, field, entered };
}

describe('back from a question to the field it came over', () => {
  it('by touch stops at the edge of the field: the keyboard waits for a tap', () => {
    const { w, entered } = answered(true);
    expect(entered).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(w.get('[data-field-shell]').element);
    w.unmount();
  });

  it('with a mouse goes on typing', () => {
    const { w, field } = answered(false);
    expect(document.activeElement).toBe(field);
    w.unmount();
  });
});
