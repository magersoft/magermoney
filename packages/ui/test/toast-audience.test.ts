import { afterEach, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { TOAST_AUDIENCE_KEY, Toaster, dropToasts, untilNextSheet, useToast } from '../src/index';

/** A write is answered when it is answered, and by then somebody else may be at the screen. */
const who = ref<string | null>('anna');
enableAutoUnmount(afterEach);
afterEach(() => {
  dropToasts();
  who.value = 'anna';
});

function screen(provided = true) {
  let said!: ReturnType<typeof useToast>;
  const Screen = defineComponent({
    setup() {
      said = useToast();
      return () => h(Toaster);
    },
  });
  mount(Screen, {
    attachTo: document.body,
    global: { provide: provided ? { [TOAST_AUDIENCE_KEY as symbol]: () => who.value } : {} },
  });
  return said.toast;
}
const page = () => document.body.textContent ?? '';
const drawn = (words: string) => vi.waitFor(() => expect(page()).toContain(words));

it.each(['message', 'success', 'error'] as const)(
  'says nothing to the next person of what the previous one did: %s',
  async (kind) => {
    const before = screen();
    who.value = 'boris';
    before[kind]('Of Anna');
    before('Of Anna too');
    useToast().toast('Of Boris');
    await drawn('Of Boris');
    expect(page()).not.toContain('Of Anna');
  },
);

it('says nothing where nobody is signed in any more', async () => {
  const before = screen();
  who.value = null;
  before('Of Anna');
  useToast().toast('Of the app');
  await drawn('Of the app');
  expect(page()).not.toContain('Of Anna');
});

it('tells the same person, also when their session was away for a while', async () => {
  const toast = screen();
  who.value = null;
  who.value = 'anna';
  toast.error('Of Anna');
  await drawn('Of Anna');
});

it('tells the person who came after a screen was built for nobody', async () => {
  who.value = null;
  const toast = screen();
  who.value = 'anna';
  toast('Of Anna');
  await drawn('Of Anna');
  who.value = 'boris';
  toast('Later');
  useToast().toast('Of Boris');
  await drawn('Of Boris');
  expect(page()).not.toContain('Later');
});

it('does not take the messages of the next person away with one that was not said', async () => {
  const before = screen();
  who.value = 'boris';
  useToast().toast('Of Boris');
  await drawn('Of Boris');
  const unsaid = before('Of Anna');
  untilNextSheet(unsaid);
  before.dismiss(unsaid);
  await new Promise((done) => setTimeout(done, 400));
  expect(page()).toContain('Of Boris');
});

it('says everything where the app does not tell who is there', async () => {
  screen(false)('Anyone');
  await drawn('Anyone');
});

it('draws the next message under the id of one that was taken out', async () => {
  const toast = screen();
  toast('First', { id: 'settings' });
  await drawn('First');
  dropToasts();
  await vi.waitFor(() => expect(page()).not.toContain('First'));
  toast('Second', { id: 'settings' });
  await drawn('Second');
});
