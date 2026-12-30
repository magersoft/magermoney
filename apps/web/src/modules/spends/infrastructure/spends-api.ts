import { SpendsPageSchema, type SpendDto, type SpendsPage } from '@magermoney/contracts';
import { ApiError, parse, type ApiClient } from '@/shared/api/client';
import { sameRead } from '@/shared/api/connection';

/** The Spends of a day or later, and the ones learnt of after a moment whatever their day is. */
export interface SpendsSince {
  from: string;
  knownAfter: string;
}

/** As many as the API gives at once. */
const SPENDS_PAGE = 200;

export const spendsApi = (client: ApiClient) => ({
  /**
   * All of them, page after page: a part of the list would pass for the whole of it.
   * `some`: the server has said that there are some.
   */
  since: async (since: SpendsSince, some: boolean): Promise<SpendDto[]> => {
    const ask = sameRead();
    const all: SpendDto[] = [];
    const asked = new Set<string>();
    let before: string | null = null;
    do {
      const q: URLSearchParams = new URLSearchParams({
        ...since,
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
      if (before && asked.has(before))
        throw new ApiError(200, 'MALFORMED_RESPONSE', 'The pages go round');
      if (before) asked.add(before);
    } while (before);
    /* One whose day was changed between two pages is on both. */
    return [...new Map(all.map((s) => [s.id, s])).values()];
  },
});
