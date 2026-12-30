import type { SpendDto, SpendsQuery } from '@magermoney/contracts';
import type { AccountRow } from '../../accounts/application/account-repository.js';

export type Spend = Omit<SpendDto, 'createdAt' | 'knownAt' | 'updatedAt' | 'version'>;
/** Only spends created after the effective statement participate. Orphans share one total. */
export interface Charge {
  id: string | null;
  due: string;
  taken: string;
}

export type SpendPosition = Pick<SpendDto, 'spentOn' | 'createdAt' | 'id'>;
export type SpendList = Omit<SpendsQuery, 'before'> & { before?: SpendPosition };
export interface SpendRepository {
  list(user: string, query: SpendList): Promise<SpendDto[]>;
  find(user: string, id: string): Promise<SpendDto | null>;
  has(user: string, account: string): Promise<boolean>;
  currencyCount(user: string, code: string): Promise<number>;
  insert(user: string, data: Spend): Promise<SpendDto>;
  update(user: string, data: Spend, knownChanged: boolean): Promise<SpendDto>;
  delete(user: string, id: string): Promise<void>;
  detach(user: string, budget: string): Promise<void>;
  charges(user: string, account: AccountRow): Promise<Charge[]>;
  protected(user: string, account: string, entry: string, proposed?: string): Promise<boolean>;
}
