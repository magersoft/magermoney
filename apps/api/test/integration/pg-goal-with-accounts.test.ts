import { describe, expect, it } from 'vitest';
import type { Repos } from '../../src/app.js';
import { updateAccount } from '../../src/modules/accounts/application/update-account.js';
import { createGoal } from '../../src/modules/goals/application/goals.js';
import type { UnitOfWork } from '../../src/shared/db/unit-of-work.js';
import { deps, newUser, usd } from './helpers.js';

const { repos } = deps;
const car = { name: 'Car', targetAmount: '10000', currency: 'USD' };

describe('a goal made together with its accounts', () => {
  it('leaves no goal and no link behind when it fails half way', async () => {
    const uid = await newUser('goal-half');
    const a = await repos.accounts.create(uid, usd('a'));
    const b = await repos.accounts.create(uid, usd('b'));
    let links = 0;
    const failing: UnitOfWork<Repos> = (fn) =>
      deps.uow((r) =>
        fn({
          ...r,
          accounts: new Proxy(r.accounts, {
            get(target, prop) {
              const value = Reflect.get(target, prop, target) as unknown;
              if (prop === 'setGoal')
                return async (...args: unknown[]) => {
                  if ((links += 1) === 2) throw new Error('connection lost');
                  return (value as (...x: unknown[]) => unknown).apply(target, args);
                };
              return typeof value === 'function' ? value.bind(target) : value;
            },
          }),
        }),
      );
    await expect(
      createGoal({ ...deps, uow: failing })(uid, { ...car, accountIds: [a.id, b.id] }),
    ).rejects.toThrow('connection lost');
    expect(links).toBe(2);
    expect(await repos.goals.list(uid)).toEqual([]);
    expect((await repos.accounts.list(uid)).map((x) => x.goalId)).toEqual([null, null]);
  });

  it('gives an account to one of two goals made at the same moment', async () => {
    const uid = await newUser('goal-race');
    const a = await repos.accounts.create(uid, usd('a'));
    const made = await Promise.all(
      ['Car', 'Bike'].map((name) => createGoal(deps)(uid, { ...car, name, accountIds: [a.id] })),
    );
    expect(made.filter((r) => r.isOk())).toHaveLength(1);
    const refused = made.find((r) => r.isErr())!;
    expect(refused._unsafeUnwrapErr()).toMatchObject({ code: 'account_already_linked' });
    const goals = await repos.goals.list(uid);
    expect(goals).toHaveLength(1);
    expect((await repos.accounts.findById(uid, a.id))!.goalId).toBe(goals[0]!.id);
  });

  it('does not take an account from a goal that got it a moment earlier', async () => {
    const uid = await newUser('goal-link-race');
    const a = await repos.accounts.create(uid, usd('a'));
    const first = (await createGoal(deps)(uid, car))._unsafeUnwrap();
    const second = (await createGoal(deps)(uid, { ...car, name: 'Bike' }))._unsafeUnwrap();
    const linked = await Promise.all(
      [first, second].map((g) => updateAccount(deps)(uid, a.id, { goalId: g.id })),
    );
    expect(linked.filter((r) => r.isOk())).toHaveLength(1);
  });
});
