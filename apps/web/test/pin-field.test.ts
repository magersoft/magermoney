import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, type VueWrapper } from '@vue/test-utils';
import { ref } from 'vue';
import { createAttempt } from '../src/shared/privacy/attempt';
import { deviceWay } from '../src/shared/privacy/device-way';
import PinField from '../src/shared/privacy/PinField.vue';

let w: VueWrapper;
afterEach(() => {
  w?.unmount();
  vi.useRealTimers();
});

function field(props: Record<string, unknown> = {}) {
  const value = ref('');
  const complete = vi.fn();
  w = mount(
    {
      components: { PinField },
      setup: () => ({ value, complete, props }),
      template: `<PinField v-model="value" id="pin" label="PIN" v-bind="props" @complete="complete" />`,
    },
    { attachTo: document.body },
  );
  const input = w.get<HTMLInputElement>('input');
  const type = async (text: string) => {
    input.element.value = text;
    await input.trigger('input');
  };
  const dots = () => w.findAll('[data-filled="true"]').length;
  return { value, complete, input, type, dots };
}

describe('the PIN field', () => {
  it('is one labelled field with a digit keyboard, and shows dots instead of digits', async () => {
    const { input, type, dots, value } = field({ hint: 'Шесть цифр' });
    expect(w.get('label').attributes('for')).toBe('pin');
    expect(input.attributes()).toMatchObject({ inputmode: 'numeric', autocomplete: 'off' });
    // A password field makes a browser offer to keep the PIN, which would undo it.
    expect(input.attributes('type')).toBe('text');
    expect(document.getElementById(input.attributes('aria-describedby')!)?.textContent).toContain(
      'Шесть цифр',
    );
    await type('1357');
    expect(value.value).toBe('1357');
    expect(dots()).toBe(4);
    expect(document.documentElement.outerHTML).not.toContain('1357');
  });

  it('takes digits only, a pasted code with spaces too, and says once that it is full', async () => {
    const { type, complete, value, input } = field();
    await type('12a');
    expect([value.value, input.element.value]).toEqual(['12', '12']);
    await type('135 790');
    expect(value.value).toBe('135790');
    expect(complete).toHaveBeenCalledExactlyOnceWith('135790');
    // A seventh digit is not a second attempt.
    await type('1357901');
    expect(input.element.value).toBe('135790');
    expect(complete).toHaveBeenCalledOnce();
  });

  it('keeps the focus and takes nothing while it is held', async () => {
    const { type, value, input, complete } = field({ held: true });
    input.element.focus();
    await type('135790');
    expect([value.value, input.element.value]).toEqual(['', '']);
    expect(complete).not.toHaveBeenCalled();
    expect(input.attributes('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(input.element);
  });

  it('ties its error to the field', () => {
    const { input } = field({ error: 'PIN не подошёл' });
    expect(input.attributes('aria-invalid')).toBe('true');
    const ids = input.attributes('aria-describedby')!.split(' ');
    expect(ids.map((id) => document.getElementById(id)?.textContent).join()).toContain(
      'PIN не подошёл',
    );
  });
});

describe('a check that can be called off', () => {
  const make = () => {
    const cancel = vi.fn();
    return { cancel, ...createAttempt({ cancel, credentialTarget: () => undefined }) };
  };

  it('says after five seconds that the device is slow, and only while it waits', async () => {
    vi.useFakeTimers();
    const { run, slow, busy } = make();
    let done!: () => void;
    const answer = run(() => new Promise<void>((resolve) => (done = resolve)));
    await vi.advanceTimersByTimeAsync(4_999);
    expect([busy.value, slow.value]).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(1);
    expect(slow.value).toBe(true);
    done();
    await answer;
    expect([busy.value, slow.value]).toEqual([false, false]);
  });

  it('gives nobody an answer that was called off, and it cannot end the next check', async () => {
    const { run, cancel, stop, busy } = make();
    const answers: ((value: string) => void)[] = [];
    const ask = () => run(() => new Promise<string>((resolve) => answers.push(resolve)));
    const first = ask();
    stop();
    expect(cancel).toHaveBeenCalledOnce();
    expect(busy.value).toBe(false);
    const second = ask();
    answers[0]!('late');
    expect(await first).toBeUndefined();
    expect(busy.value).toBe(true);
    answers[1]!('fresh');
    expect(await second).toBe('fresh');
  });
});

describe('what the device calls its own check', () => {
  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)', 5, 'face'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5, 'face'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0, 'touch'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10, 'hello'],
    ['Mozilla/5.0 (Linux; Android 16; K)', 5, 'other'],
    ['', 0, 'other'],
  ])('%s, %i touch points: %s', (userAgent, maxTouchPoints, way) => {
    expect(deviceWay({ userAgent, maxTouchPoints })).toBe(way);
  });
});
