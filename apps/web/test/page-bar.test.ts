/* eslint-disable vue/one-component-per-file -- two parts of one screen are what is tested. */
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';
import { providePageBar, usePageTitle, type PageBar } from '../src/shared/layout/page-bar.js';

describe('two parts of one screen that share the bar', () => {
  it('lets the one with nothing to say leave the other alone', async () => {
    const list = ref<string | null>('Счета');
    const detail = ref<string | null>(null);
    const Part = defineComponent({
      props: { says: { type: Object, required: true } },
      setup(props) {
        usePageTitle(() => (props.says as { value: string | null }).value);
        return () => null;
      },
    });
    let bar!: PageBar;
    const says = [
      {
        get value() {
          return list.value;
        },
      },
      {
        get value() {
          return detail.value;
        },
      },
    ];
    const w = mount(
      defineComponent({
        setup() {
          bar = providePageBar();
          return () => says.map((s, i) => h(Part, { says: s, key: i }));
        },
      }),
    );
    expect(bar.title.value).toBe('Счета');

    /* The account is chosen: the list gives the place up, the account takes it. */
    list.value = null;
    detail.value = 'Карта';
    await nextTick();
    expect(bar.title.value).toBe('Карта');

    /* And back, whichever of the two is told first. */
    detail.value = null;
    list.value = 'Счета';
    await nextTick();
    expect(bar.title.value).toBe('Счета');

    w.unmount();
    expect(bar.title.value).toBeNull();
  });

  /* The first run: its way out stands in the corner, and the form inside it puts its own word there. */
  it('hands the place back to the part that held it before', async () => {
    const form = ref<string | null>(null);
    const around = ref<string | null>('Закончить');
    const Inner = defineComponent({
      setup() {
        usePageTitle(() => form.value);
        return () => null;
      },
    });
    let bar!: PageBar;
    const Around = defineComponent({
      setup() {
        usePageTitle(() => around.value);
        return () => (form.value ? h(Inner) : null);
      },
    });
    mount(
      defineComponent({
        setup() {
          bar = providePageBar();
          return () => h(Around);
        },
      }),
    );
    around.value = null;
    form.value = 'Создать';
    await nextTick();
    expect(bar.title.value).toBe('Создать');

    /* The form still has something to say as it goes. */
    around.value = 'Закончить';
    form.value = 'Создать (идёт)';
    await nextTick();
    form.value = null;
    await nextTick();
    expect(bar.title.value).toBe('Закончить');
  });
});
