import { Money, type IsoDate, type SpendOnAccount } from '../../src/index.js';

type Entry = { amount: Money; at: string; on: IsoDate } & (
  { by: 'hand' } | { by: 'spend'; spend: string; spent: Money }
);
interface Recorded extends SpendOnAccount {
  id: string;
  way: 'balance' | 'counted' | 'debit';
  createdAt: string;
}

const plus = (a: Money, b: Money) => a.add(b)._unsafeUnwrap();
const minus = (a: Money, b: Money) => a.subtract(b)._unsafeUnwrap();

/**
 * One Account by the rules of ADR 0040, for the examples that have to be walked
 * through from the first Spend to «free» and not from a sum made up at the end.
 * A model and not the server: it knows balances written by hand and Spends only,
 * each of them later than the one before.
 */
export class SpentAccount {
  private readonly entries: Entry[] = [];
  private readonly recorded: Recorded[] = [];
  private tick = 0;

  constructor(
    readonly id: string,
    opening: Money,
    on: IsoDate,
  ) {
    this.write(opening, on);
  }

  get balance(): Money {
    return this.entries.at(-1)!.amount;
  }
  /** The day of the last balance by hand: an entry of a Spend is no update. */
  get updatedOn(): IsoDate {
    return this.entries.findLast((e) => e.by === 'hand')!.on;
  }
  get spends(): SpendOnAccount[] {
    return this.recorded;
  }

  write(amount: Money, on: IsoDate): this {
    this.entries.push({ by: 'hand', amount, on, at: this.moment(on) });
    return this;
  }
  spend(id: string, amount: Money, on: IsoDate, way: Recorded['way'] = 'debit'): this {
    const at = this.moment(on);
    this.recorded.push({
      id,
      way,
      accountId: this.id,
      accountAmount: amount,
      spentOn: on,
      createdAt: at,
      knownAt: at,
    });
    return this.settle(on);
  }
  /** The amount of a Spend put right on `on`; its own day stays. */
  correct(id: string, amount: Money, on: IsoDate): this {
    const spend = this.recorded.find((s) => s.id === id)!;
    Object.assign(spend, { accountAmount: amount, knownAt: this.moment(on) });
    return this.settle(on);
  }

  private moment(on: IsoDate): string {
    this.tick += 1;
    return `${on}T12:00:00.${String(this.tick).padStart(3, '0')}Z`;
  }
  /** The last balance by hand, found from the top with what the Spends took put back. */
  private anchor(): Entry {
    let base = this.balance;
    return this.entries.findLast((e) => {
      if (e.by === 'hand') return e.amount.amount.eq(base.amount);
      base = plus(base, e.spent);
      return false;
    })!;
  }
  /** «Bring the Account to its Spends»: the difference goes on top, as one entry each. */
  private settle(on: IsoDate): this {
    const { at } = this.anchor();
    for (const s of this.recorded) {
      if (s.createdAt <= at) continue;
      const none = Money.zero(s.accountAmount.currency);
      const taken = this.entries.reduce(
        (sum, e) => (e.by === 'spend' && e.spend === s.id ? plus(sum, e.spent) : sum),
        none,
      );
      const spent = minus(s.way === 'debit' ? s.accountAmount : none, taken);
      if (spent.isZero()) continue;
      const amount = minus(this.balance, spent);
      this.entries.push({ by: 'spend', spend: s.id, spent, amount, on, at: this.moment(on) });
    }
    return this;
  }
}
