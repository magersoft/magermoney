import { describe, expect, it } from 'vitest';
import type { Repos } from '../../src/app.js';
import { setAccountArchived } from '../../src/modules/accounts/application/archive-account.js';
import { updateAccount } from '../../src/modules/accounts/application/update-account.js';
import { createGoal, deleteGoal, updateGoal } from '../../src/modules/goals/application/goals.js';
import type { UnitOfWork } from '../../src/shared/db/unit-of-work.js';
import { asUser, deps, newUser, sql, usd } from './helpers.js';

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

describe('the stamp of a goal that was reached', () => {
  const at = new Date('2026-09-01T00:00:00.000Z').toISOString();
  const holding = (uid: string, name: string, amount: string, currency = 'USD') =>
    repos.accounts.create(uid, { ...usd(name), currency }, { amount, recordedAt: at });
  const link = async (uid: string, accountId: string, goalId: string) =>
    (await updateAccount(deps)(uid, accountId, { goalId }))._unsafeUnwrap();
  const stamp = async (uid: string, id: string) =>
    (await repos.goals.findById(uid, id))!.achievedAt;

  it('never stamps a live goal from its snapshot', async () => {
    const uid = await newUser('unstamped');
    const account = await holding(uid, 'saved', '20000');
    const live = (
      await createGoal(deps)(uid, {
        ...car,
        targetRule: { kind: 'expenses', months: 2 },
        accountIds: [account.id],
        sharedWith: {},
      })
    )._unsafeUnwrap();
    expect(await stamp(uid, live.id)).toBeNull();
  });
  it('leaves out an account in the archive, and one already put stays', async () => {
    const uid = await newUser('goal-stamp');
    const old = await holding(uid, 'old', '6000');
    const next = await holding(uid, 'next', '5000');
    const goal = (await createGoal(deps)(uid, { ...car, accountIds: [old.id] }))._unsafeUnwrap();
    (await setAccountArchived(deps)(uid, old.id, true))._unsafeUnwrap();
    await link(uid, next.id, goal.id);
    expect(await stamp(uid, goal.id)).toBeNull();

    await link(uid, (await holding(uid, 'last', '5000')).id, goal.id);
    const put = await stamp(uid, goal.id);
    expect(put).not.toBeNull();
    (await setAccountArchived(deps)(uid, next.id, true))._unsafeUnwrap();
    await link(uid, (await holding(uid, 'more', '1')).id, goal.id);
    expect(await stamp(uid, goal.id)).toBe(put);
  });

  it('is not put over a debt in another currency', async () => {
    const uid = await newUser('goal-stamp-debt');
    const ids = [
      (await holding(uid, 'enough', '11000')).id,
      (await holding(uid, 'debt', '-900', 'EUR')).id,
    ];
    const goal = (await createGoal(deps)(uid, { ...car, accountIds: ids }))._unsafeUnwrap();
    expect(goal.achievedAt).toBeNull();
  });
});

it('mirrors old links, versions extra ones and releases only the deleted goal', async () => {
  const uid = await newUser('shared');
  const a = await repos.accounts.create(uid, usd('a'));
  const first = (await createGoal(deps)(uid, { ...car, accountIds: [a.id] }))._unsafeUnwrap();
  const before = (await repos.accounts.findById(uid, a.id))!;
  const targetRule = { kind: 'expenses', months: 3 } as const;
  const second = (
    await createGoal(deps)(uid, {
      ...car,
      targetRule,
      accountIds: [a.id],
      sharedWith: { [a.id]: [first.id] },
    })
  )._unsafeUnwrap();
  expect(second.targetRule).toEqual(targetRule);
  const both = (await repos.accounts.findById(uid, a.id))!;
  expect(both.version).not.toEqual(before.version);
  expect(both.goalIds).toEqual([first.id, second.id].sort());
  expect((await repos.accounts.setGoal(uid, a.id, null))!.goalIds).toEqual([second.id]);
  await repos.accounts.setGoal(uid, a.id, first.id);
  const previous = (await repos.accounts.findById(uid, a.id))!;
  await deleteGoal(deps)(uid, second.id);
  expect((await repos.accounts.findById(uid, a.id))!.version).not.toBe(previous.version);
  expect((await repos.accounts.findById(uid, a.id))!.goalIds).toEqual([first.id]);
  expect(await repos.accounts.listByGoal(uid, first.id)).toHaveLength(1);
});

it('keeps both links across account archive, protects them by owner and can uncheck the last link', async () => {
  const uid = await newUser('share-owner');
  const other = await newUser('share-neighbour');
  const account = await repos.accounts.create(uid, usd('saved'));
  const a = (await createGoal(deps)(uid, car))._unsafeUnwrap();
  const b = (await createGoal(deps)(uid, { ...car, name: 'Trip' }))._unsafeUnwrap();
  const ids = [a.id, b.id].sort();
  const save = (goalIds: string[]) => updateAccount(deps)(uid, account.id, { goalIds });
  const linked = (await save(ids))._unsafeUnwrap();
  expect(linked.goalIds).toEqual(ids);
  expect(linked.goalId).toBe(a.id);
  (await updateGoal(deps)(uid, b.id, { sortOrder: -1 }))._unsafeUnwrap();
  expect((await repos.accounts.findById(uid, account.id))!.goalId).toBe(b.id);
  await repos.accounts.setGoal(uid, account.id, a.id);
  expect((await repos.accounts.setGoal(uid, account.id, null))!.goalIds).toEqual(ids);
  const rows = (reader: string) =>
    asUser(reader, (tx) => tx`select goal_id from goal_accounts where account_id=${account.id}`);
  expect(await rows(uid)).toHaveLength(2);
  expect(await rows(other)).toHaveLength(0);
  await repos.accounts.setArchived(uid, account.id, new Date().toISOString());
  expect((await repos.accounts.findById(uid, account.id))!.goalIds).toEqual(ids);
  await repos.accounts.setArchived(uid, account.id, null);
  expect((await save([b.id]))._unsafeUnwrap().goalIds).toEqual([b.id]);
  expect((await save([]))._unsafeUnwrap().goalIds).toEqual([]);
  expect(await rows(uid)).toHaveLength(0);
});

it('relinks after a legacy archive without accepting a new link to an archived goal', async () => {
  const uid = await newUser('goal-rollback');
  const a = await repos.accounts.create(uid, usd('saved'));
  const old = (
    await createGoal(deps)(uid, { ...car, accountIds: [a.id], sharedWith: {} })
  )._unsafeUnwrap();
  const live = (await createGoal(deps)(uid, { ...car, name: 'Trip' }))._unsafeUnwrap();
  // The pre-migration application archives the goal and only clears the old slot.
  await sql.begin(async (tx) => {
    await tx`update goals set archived_at=now() where user_id=${uid} and id=${old.id}`;
    await tx`update accounts set goal_id=null where user_id=${uid} and goal_id=${old.id}`;
  });
  const stale = (await repos.accounts.findById(uid, a.id))!;
  expect(stale).toMatchObject({ goalId: null, goalIds: [old.id] });
  const patch = (goalIds: string[]) => updateAccount(deps)(uid, a.id, { goalIds });
  const result = await patch([...stale.goalIds!, live.id]);
  expect(result.isOk()).toBe(true);
  const linked = result._unsafeUnwrap();
  expect(linked).toMatchObject({ goalId: live.id, goalIds: [live.id] });
  expect((await patch([live.id, old.id]))._unsafeUnwrapErr()).toMatchObject({
    code: 'goal_archived',
  });
  expect((await repos.accounts.findById(uid, a.id))!.goalIds).toEqual([live.id]);
});
