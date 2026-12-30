import {
  AccountDtoSchema,
  SpendDtoSchema,
  SpendsPageSchema,
  type SpendDto,
  type SpendSeen,
  type SpendsPage,
  type UpdateSpendInput,
} from '@magermoney/contracts';
import {
  ApiError,
  parse,
  refusalIn,
  type ApiClient,
  type ResponseSchema,
} from '@/shared/api/client';
import { sameRead } from '@/shared/api/connection';
import { deleteRecord, versionHeader } from '@/shared/api/edits';

/** The Spends of a day or later, and the ones learnt of after a moment whatever their day is. */
export interface SpendsSince {
  from: string;
  knownAfter: string;
}
/** The Spends of one Budget, or the ones without any. */
export interface SpendsUnder {
  budgetId: string;
}
export const NO_BUDGET = 'none';

/** As many as the API gives at once. */
const SPENDS_PAGE = 200;

export interface SpendList {
  startedAt: number;
  items: SpendDto[];
}
let lastStart = 0;

/** After a restart the device clock may be behind the lists restored from disk. */
export function resumeSpendReads(latest: number) {
  lastStart = Math.max(lastStart, latest);
}

/**
 * A refusal is about the Spend, changed elsewhere, or about its Account: the balance the
 * promise was worked out from is another one by now.
 */
const refused: ResponseSchema<object> = {
  safeParse(input) {
    const spend = SpendDtoSchema.safeParse(input);
    return spend.success ? spend : AccountDtoSchema.safeParse(input);
  },
};

export const spendsApi = (client: ApiClient) => {
  /** Page after page, for as long as `on` says so. */
  async function read(
    asked: Partial<SpendsSince & SpendsUnder>,
    some: boolean,
    on: (all: SpendDto[]) => boolean = () => true,
  ): Promise<SpendDto[]> {
    const ask = sameRead();
    const all: SpendDto[] = [];
    const passed = new Set<string>();
    let before: string | null = null;
    do {
      const q: URLSearchParams = new URLSearchParams({
        ...asked,
        limit: String(SPENDS_PAGE),
        ...(before ? { before } : {}),
      });
      let page: SpendsPage;
      try {
        page = await parse(
          await ask(() => client.fetch(`/spends?${q}`, { method: 'GET' })),
          SpendsPageSchema,
        );
      } catch (e) {
        /* A server of before the Spends has no such list, and nothing to put in it. */
        if (e instanceof ApiError && e.status === 404 && !before && !some) return [];
        throw e;
      }
      all.push(...page.items);
      before = page.next;
      if (before && passed.has(before))
        throw new ApiError(200, 'MALFORMED_RESPONSE', 'The pages go round');
      if (before) passed.add(before);
    } while (before && on(all));
    /* One whose day was changed between two pages is on both. */
    return [...new Map(all.map((s) => [s.id, s])).values()];
  }

  return {
    /**
     * All of them, newest first: a part of the list would pass for the whole of it.
     * `some`: the server has said that there are some.
     */
    all: async (asked: SpendsSince | SpendsUnder, some: boolean): Promise<SpendList> => {
      // Date the whole list before page one, ordering even reads in the same millisecond.
      lastStart = Math.max(Date.now(), lastStart + 1);
      return { startedAt: lastStart, items: await read({ ...asked }, some) };
    },
    /** One by its id. The server has no address for it, so the list is read until it is there. */
    one: async (id: string): Promise<SpendDto | null> => {
      const is = (s: SpendDto) => s.id === id;
      return (await read({}, true, (all) => !all.some(is))).find(is) ?? null;
    },
    update: async (id: string, input: UpdateSpendInput, version?: string): Promise<SpendDto> => {
      const res = await client.fetch(`/spends/${id}`, {
        method: 'PATCH',
        headers: versionHeader(version),
        body: JSON.stringify(input),
      });
      if (!res.ok) throw await refusalIn(res, refused);
      return parse(res, SpendDtoSchema);
    },
    remove: (id: string, seen: SpendSeen | undefined, version?: string): Promise<void> =>
      deleteRecord(client, `/spends/${id}`, refused, version, seen ? { seen } : {}),
  };
};
