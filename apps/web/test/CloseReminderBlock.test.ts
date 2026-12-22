/**
 * The line on Home that says whether last month can be closed yet (spec,
 * "Close reminder"). It never blocks: both states lead to the close.
 */
import { describe, expect, it } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { CloseReminder } from '@magermoney/domain';
import ru from '../src/locales/ru.json';
import { ruPlural } from '../src/app/i18n.js';
import CloseReminderBlock from '../src/modules/dashboard/ui/CloseReminderBlock.vue';

async function render(reminder: CloseReminder) {
  const blank = { template: '<div />' };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: blank },
      { path: '/close', name: 'close-month', component: blank },
    ],
  });
  await router.push('/');
  const wrapper = mount(CloseReminderBlock, {
    props: { reminder },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'ru',
          messages: { ru },
          pluralRules: { ru: ruPlural },
        }),
        router,
      ],
    },
  });
  await flushPromises();
  return wrapper;
}

const NOVEMBER = { year: 2026, month: 11 };
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

describe('CloseReminderBlock', () => {
  it('says what the month is waiting for, and still leads to the close', async () => {
    const w = await render({ month: NOVEMBER, state: 'waiting', pending: ['Salary', 'Bonus'] });
    const link = w.get('a');
    // What the link opens is said to a screen reader: the visible line names only the state.
    expect(squash(link.text())).toBe(
      'Ноябрь не закрыт · ждём: Salary, Bonus. Открыть закрытие месяца',
    );
    expect(link.get('.sr-only').text()).toBe('. Открыть закрытие месяца');
    expect(link.attributes('href')).toBe('/close');
  });

  it('offers to close the month once its money has come', async () => {
    const w = await render({ month: NOVEMBER, state: 'ready' });
    const link = w.get('a');
    expect(squash(link.text())).toBe('Можно закрыть ноябрь');
    expect(link.attributes('href')).toBe('/close');
  });
});
