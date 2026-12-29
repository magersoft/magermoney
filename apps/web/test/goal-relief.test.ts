import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, type VueWrapper } from '@vue/test-utils';
import { leaks } from '@magermoney/ui/test/leaks';
import GoalPage from '../src/modules/goals/ui/GoalPage.vue';
import SavingsPage from '../src/modules/savings/ui/SavingsPage.vue';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { amountsSwitch, giveWidth, screen, stillClock } from './fixtures/hidden-amounts.js';

/** One goal with two accounts, in every state its amounts can bring it to. */
const GOAL = '11111111-1111-4111-8111-111111111111';
const EURO = '22222222-2222-4222-8222-222222222222';
const DOLLAR = '33333333-3333-4333-8333-333333333333';

interface Told {
  target?: string;
  achieved?: boolean;
  /** Closing balances from July on, the last one now; null is nobody wrote it down. */
  euro: (string | null)[];
  dollar: (string | null)[];
  /** What the second account is in, and whether it is put away. */
  second?: string;
  archived?: boolean;
}
const STARTS = 7;
const steady: Told = {
  euro: ['1000', '1400', '1800', '2200', '2600', '2600'],
  dollar: ['1160', '1160', '1160', '1160', '1160', '1160'],
};
const STATES: Record<string, Told> = {
  'on time': steady,
  late: { ...steady, target: '90000' },
  'over 50 years off': { ...steady, target: '9000000' },
  'not growing': { ...steady, euro: ['2600', '2600', '2600', '2600', '2600', '2600'] },
  reached: { ...steady, target: '1500', achieved: true },
  'was reached': { ...steady, achieved: true },
  'in debt': { euro: ['-900', '-700', '-500', '-300', '-200', '-150'], dollar: steady.dollar },
  'written down today': {
    euro: [null, null, null, null, null, '2600'],
    dollar: [null, null, null, null, null, '1160'],
  },
  'one account without a balance': {
    ...steady,
    dollar: [null, null, null, null, null, null],
  },
  'no balances at all': {
    euro: [null, null, null, null, null, null],
    dollar: [null, null, null, null, null, null],
  },
};

const journalOf = (id: string, held: (string | null)[]) =>
  held
    .flatMap((amount, i) =>
      amount === null
        ? []
        : [
            {
              id: `${String(i + 1).repeat(8)}-0000-4000-8000-${id.slice(0, 12).replace(/-/g, '0')}`,
              accountId: id,
              amount,
              recordedAt: `2026-${String(STARTS + i).padStart(2, '0')}-10T09:00:00.000Z`,
              origin: 'manual',
              transferId: null,
              inflowId: null,
              note: null,
            },
          ],
    )
    .reverse();

let w: VueWrapper | undefined;
async function open(
  told: Told,
  {
    at = `/goals/${GOAL}`,
    locale = 'ru',
    journals = true,
    targetDate = '2028-06-01',
  }: {
    at?: string;
    locale?: 'ru' | 'en';
    journals?: boolean;
    targetDate?: string | null;
  } = {},
) {
  const account = (id: string, currency: string, held: (string | null)[]) =>
    acc(id, currency, {
      goalId: GOAL,
      balance: held.at(-1),
      balanceRecordedAt: held.at(-1) === null ? null : '2026-12-10T09:00:00.000Z',
      archivedAt: id === DOLLAR && told.archived ? '2026-11-20T09:00:00.000Z' : null,
    });
  const opened = await mountAt(
    at === '/goals' ? SavingsPage : GoalPage,
    at,
    apiOf((p) => {
      if (p === '/goals')
        return json([
          {
            id: GOAL,
            name: 'Машина',
            icon: null,
            color: null,
            targetAmount: told.target ?? '8000',
            currency: 'EUR',
            targetDate,
            achievedAt: told.achieved ? '2026-10-02T10:00:00.000Z' : null,
            archivedAt: null,
            sortOrder: 0,
          },
        ]);
      if (p === '/accounts')
        return json([
          account(EURO, 'EUR', told.euro),
          account(DOLLAR, told.second ?? 'USD', told.dollar),
        ]);
      if (p.includes('/balances')) {
        if (!journals) return json({ error: { code: 'internal', message: 'no' } }, 500);
        return json(p.includes(EURO) ? journalOf(EURO, told.euro) : journalOf(DOLLAR, told.dollar));
      }
      return undefined;
    }),
    {},
    true,
    undefined,
    locale,
  );
  w = opened.wrapper;
  for (let i = 0; i < 5; i++) await flushPromises();
  return opened;
}
function close() {
  w?.unmount();
  w = undefined;
  document.body.innerHTML = '';
}
const text = (id: string) => w!.get(`[data-testid="${id}"]`).text().replace(/\s/g, ' ');

beforeEach(() => {
  amountsSwitch(false);
  stillClock(new Date('2026-12-15T09:00:00.000Z'));
  giveWidth();
});
afterEach(() => {
  close();
  vi.unstubAllGlobals();
});

describe('a goal on its own screen', () => {
  it('says whether it is on time before any amount, and what that rests on', async () => {
    await open(steady);
    // 1 160 dollars at 1.16 are 1 000 euros: 3 600 held, 4 400 to go at 400 a month: 11 months.
    // Until June 1 there are 17 months and 17 days of the 31 of the next: 4 400 / 17.548 = 250.74.
    expect(
      w!.findAll('[data-testid="goal-verdict"] p').map((p) => p.text().replace(/\s/g, ' ')),
    ).toEqual(['Успеваете к сроку', 'Достаточно откладывать € 251 в месяц. Сейчас выходит € 400.']);
    expect(text('goal-funded')).toContain('3 600');
    expect(text('goal-of')).toBe('из € 8 000,00, осталось € 4 400,00');
    expect(text('goal-deadline')).toBe(
      'Срок 1 июня 2028. С таким темпом соберёте около ноября 2027.',
    );
    expect(text('goal-basis')).toBe(
      'Темп посчитан с августа по ноябрь. Прогноз верен, если копить так же.',
    );
    const all = w!.text();
    expect(all.indexOf('Успеваете')).toBeLessThan(all.indexOf('Собрано'));
  });

  it('draws a year of its accounts under the line of the goal, and reads any month', async () => {
    await open(steady);
    const stage = w!.get('[data-slot="relief-stage"]');
    expect(stage.get('.relief-level-label').text().replace(/\s/g, ' ')).toBe('Цель € 8 000');
    // The scale ends above the goal: 8 000 with its clearance is under 9 000.
    expect(stage.text().replace(/\s/g, ' ')).toContain('€ 9 000');
    const top = (selector: string) =>
      parseFloat((stage.get(selector).element as HTMLElement).style.top);
    expect(top('.relief-level')).toBeGreaterThan(top('.relief-line'));
    expect(top('.relief-level')).toBeLessThan(top('.relief-zero'));

    expect(text('goal-relief-reading')).toContain('Декабрь 2026');
    expect(text('goal-relief-reading')).toContain('В начале месяца было € 3 600,00');
    await w!.get('[data-testid="month-prev"]').trigger('click');
    expect(text('goal-relief-reading')).toContain('Ноябрь 2026');
    expect(text('goal-relief-reading')).toContain('На счетах цели € 3 600,00, осталось € 4 400,00');
    expect(text('goal-relief-change')).toContain('400');
    for (let i = 0; i < 5; i++) await w!.get('[data-testid="month-prev"]').trigger('click');
    expect(text('goal-relief-reading')).toContain('Июнь 2026');
    expect(text('goal-relief-reading')).toContain('Остатков ещё не было');
    expect(w!.find('[data-testid="goal-relief-change"]').exists()).toBe(false);
  });

  it('reads every month aloud in the order of the language, and shows the sign first', async () => {
    await open(steady);
    const heard = () =>
      w!
        .get('[data-testid="goal-relief"]')
        .findAll('[aria-valuetext]')
        .map((x) => x.attributes('aria-valuetext')!.replace(/\s/g, ' '));
    expect(heard()).toEqual(['Декабрь 2026. В начале месяца было 3 600,00 €']);
    await w!.get('[data-testid="month-prev"]').trigger('click');
    expect(heard()).toEqual(['Ноябрь 2026. На счетах цели 3 600,00 €, осталось 4 400,00 €']);
    expect(text('goal-relief-reading')).toContain('На счетах цели € 3 600,00, осталось € 4 400,00');
  });

  it('raises the months over the line once there is more than the goal', async () => {
    await open(STATES.reached!);
    const stage = w!.get('[data-slot="relief-stage"]');
    expect(text('goal-verdict')).toContain('Цель достигнута, сверху € 2 100,00');
    expect(stage.text().replace(/\s/g, ' ')).toContain('€ 4 000');
  });

  it('asks for a date where there is none, and offers no verdict', async () => {
    await open(steady, { targetDate: null });
    expect(text('goal-verdict')).toContain('С таким темпом соберёте около ноября 2027');
    expect(w!.get('[data-testid="goal-set-date"]').attributes('href')).toBe(`/goals/${GOAL}/edit`);
    expect(w!.text()).not.toContain('Успеваете');
  });

  it('names what is missing once when the date has passed', async () => {
    await open(steady, { targetDate: '2026-11-01' });
    expect(text('goal-verdict')).toContain('Срок прошёл, не хватает € 4 400,00');
    expect(text('goal-of')).toBe('из € 8 000,00');
    expect(text('goal-deadline')).toBe('Срок 1 ноября');
  });

  it('says the history did not come instead of judging without it', async () => {
    await open(steady, { journals: false });
    expect(text('goal-verdict')).toContain('История остатков не загрузилась');
    expect(w!.text()).not.toContain('Пока рано судить');
    expect(w!.find('[data-slot="relief-stage"]').exists()).toBe(false);
    expect(text('goal-funded')).toContain('3 600');
  });

  it('says an account has no balance yet instead of showing a zero', async () => {
    await open(STATES['one account without a balance']!);
    expect(w!.get('ul').text()).toContain('Остаток не указан');
    expect(text('goal-verdict')).toBe('Не можем посчитать, успеваете ли');
  });

  it('does not call it reached over a debt with no rate, and names the rate as the reason', async () => {
    const debt: Told = {
      target: '2000',
      euro: ['1000', '1400', '1800', '2000', '2100', '2100'],
      dollar: ['-900', '-900', '-900', '-900', '-900', '-900'],
      second: 'RUB',
    };
    await open(debt);
    expect(text('goal-verdict')).toBe('Не можем посчитать, успеваете ли');
    expect(w!.get('[data-testid="goal-verdict"]').attributes('data-tone')).toBe('plain');
    expect(text('goal-left-out-noRate')).toContain('Без счёта «Acc RUB»: для RUB нет курса');
    expect(text('goal-relief-reading')).toContain('Не для всех счетов есть курс.');
    expect(w!.text()).not.toContain('Не у всех счетов был остаток');
    /* Neither the caption of the picture nor what is read aloud says more than the verdict. */
    const spoken = () =>
      w!
        .findAll('[aria-valuetext]')
        .map((x) => x.attributes('aria-valuetext')!.replace(/\s/g, ' '));
    const captions = async () => {
      const said = [text('goal-relief-reading'), ...spoken()];
      await w!.get('[data-testid="month-prev"]').trigger('click');
      return [...said, text('goal-relief-reading'), ...spoken()].join('\n');
    };
    const owing = await captions();
    expect(owing).toContain('Декабрь 2026На счетах цели € 2 100,00. Не для всех счетов есть курс.');
    expect(owing).toContain(
      'Декабрь 2026. На счетах цели 2 100,00 €. Не для всех счетов есть курс.',
    );
    expect(owing).not.toMatch(/собрана|осталось/);
    close();
    await open({ ...debt, dollar: debt.dollar.map(() => '900') });
    expect(text('goal-verdict')).toBe('Цель достигнута, сверху € 100,00');
    expect(await captions()).toContain('На счетах цели € 2 100,00, цель собрана');
  });

  it('keeps an account in the archive linked and out of every number, and says so by its name', async () => {
    /* It grew by more than the other: counted anywhere, it would show in the pace. */
    const grew = ['100', '1100', '2100', '3100', '4100', '5100'];
    await open({ ...steady, dollar: grew, archived: true });
    expect(text('goal-funded')).toContain('2 600');
    // 5 400 to go at the same 400 a month: thirteen and a half.
    expect(text('goal-deadline')).toContain('около января 2028');
    expect(text('goal-verdict')).toContain('Сейчас выходит € 400.');
    expect(text('goal-relief-reading')).toContain('€ 2 600');
    expect(text('goal-left-out-archived')).toBe('Счёт «Acc USD» в архиве и в цель не входит');
    expect(text(`goal-archived-${DOLLAR}`)).toContain('в архиве, не учтён');
    expect(w!.find(`[data-testid="goal-archived-${EURO}"]`).exists()).toBe(false);
    expect(w!.find(`[data-testid="goal-release-${DOLLAR}"]`).exists()).toBe(true);
    expect(w!.text()).not.toContain('Не у всех счетов');
  });

  it.each([
    ['on time', 'lucide-circle-check', 'text-positive'],
    ['late', 'lucide-triangle-alert', 'text-warning'],
    ['reached', 'lucide-circle-check', 'text-positive'],
    ['one account without a balance', null, null],
  ])('repeats the verdict in the icon: %s', async (state, icon, tint) => {
    await open(STATES[state]!);
    const drawn = w!.findAll('[data-testid="goal-verdict"] svg').map((svg) => svg.classes());
    expect(drawn).toHaveLength(icon ? 1 : 0);
    if (icon) expect(drawn[0]).toEqual(expect.arrayContaining([icon, tint]));
  });
});

/** A thousand times as much: an amount has to be long to be told from any other digits on a page. */
const thousands = (told: Told): Told => {
  const more = (amount: string | null) => (amount === null ? null : `${amount}000`);
  return {
    ...told,
    target: `${told.target ?? '8000'}000`,
    euro: told.euro.map(more),
    dollar: told.dollar.map(more),
  };
};

describe.each(['ru', 'en'] as const)('a goal while amounts are hidden (%s)', (locale) => {
  const read = async (told: Told, at: string) => {
    await open(thousands(told), { at, locale });
    const seen = {
      screen: screen(),
      found: leaks(document, ['3600000', '4400000', '8000000', '2600000', '250737']),
    };
    const words = w!.find('[data-testid="goal-verdict"]').exists();
    close();
    return { ...seen, words };
  };
  const PAGES = [`/goals/${GOAL}`, '/goals'];

  it.each(PAGES)(
    '%s shown is a page of its own in every state, or the next proves nothing',
    async (at) => {
      const shown = new Map<string, string>();
      for (const [name, told] of Object.entries(STATES)) {
        const seen = await read(told, at);
        shown.set(name, seen.screen);
        if (told === steady) expect(seen.found).not.toEqual([]);
      }
      expect(new Set(shown.values()).size).toBe(Object.keys(STATES).length);
    },
  );

  it.each(PAGES)('%s is one page in every state', async (at) => {
    amountsSwitch(true);
    const hidden = await read(steady, at);
    expect(hidden.found).toEqual([]);
    expect(hidden.words).toBe(false);
    expect(hidden.screen).toContain('••••');
    for (const [name, told] of Object.entries(STATES))
      expect((await read(told, at)).screen, name).toBe(hidden.screen);
  });

  it('keeps the date its owner set, and says no month of a forecast', async () => {
    amountsSwitch(true);
    await open(steady, { locale });
    expect(text('goal-deadline')).toBe(
      locale === 'ru' ? 'Срок 1 июня 2028' : 'Target date: Jun 1, 2028',
    );
    expect(w!.text()).not.toContain('2027');
    expect(w!.find('.relief-level').exists()).toBe(false);
  });
});
