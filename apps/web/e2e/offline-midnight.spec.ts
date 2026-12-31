import { expect, test } from './fixtures/local';
import { closedAt, otherPhone } from './support/spends';

for (const [before, after] of [
  ['2026-09-17', '2026-09-18'],
  ['2026-09-30', '2026-10-01'],
  ['2026-12-31', '2027-01-01'],
] as const) {
  test(
    'saved screens after midnight offline on ' + after,
    async ({ page, person, environment, whileOffline }) => {
      await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
      const { id } = await person.createAccount('Daily', '2026-09-01T10:00:00Z');
      const goal = await (
        await person.api('POST', '/goals', {
          name: 'Trip',
          targetAmount: '6000',
          currency: 'USD',
          targetDate: null,
        })
      ).json();
      await person.api('PATCH', '/accounts/' + id, { goalId: goal.id });
      await closedAt(
        person,
        new Date(before + 'T09:00:00Z'),
        [{ account: id, amount: '1000', currency: 'USD' }],
        { planned_outgo_usd: '300' },
      );
      const budget = await (
        await person.api('POST', '/budgets', {
          name: 'Meals',
          monthlyLimit: '300',
          currency: 'USD',
          activeFrom: '2024-01-01',
        })
      ).json();
      const phone = otherPhone(person, environment.api, id);
      await phone.write('1000', new Date(before + 'T10:00:00Z'));
      await phone.spend('18', { budgetId: budget.id, spentOn: before });
      await page.goto('/sign-in');
      await person.openSession(page);
      for (const [path, row, amount] of [
        ['/', 'vessel-headline', '282'],
        ['/accounts', 'account-row-' + id, '982'],
        ['/goals', 'goal-card-' + goal.id, '982'],
        ['/plan?tab=budgets', 'budgets-left', '282'],
      ] as const) {
        await page.clock.setSystemTime(new Date(before + 'T12:00:00Z'));
        await page.goto(path);
        await expect(page.getByTestId(row)).toContainText(amount);
        await whileOffline(async () => {
          await page.clock.setSystemTime(new Date(after + 'T12:00:00Z'));
          await page.evaluate(async () => {
            document.dispatchEvent(new Event('visibilitychange'));
            await new Promise<void>((done) =>
              requestAnimationFrame(() => requestAnimationFrame(() => done())),
            );
          });
          if (path === '/') await expect(page.getByTestId('vessel-pace')).toContainText('1-й день');
          await expect(page.getByTestId(row)).toContainText(amount);
          await expect(page.getByTestId('spends-error')).toHaveCount(0);
        });
      }
    },
  );
}
