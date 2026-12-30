import { SpendsPageSchema, type SpendDto, type SpendsPage } from '@magermoney/contracts';
import { ApiError, parse, type ApiClient } from '@/shared/api/client';

/** The Spends of a day or later, and the ones learnt of after a moment whatever their day is. */
export interface SpendsSince {
  from: string;
  knownAfter: string;
}

/** As many as the API gives at once. */
const SPENDS_PAGE = 200;

export const spendsApi = (client: ApiClient) => ({
  /** All of them, page after page: a part of the list would pass for the whole of it. */
  since: async (since: SpendsSince): Promise<SpendDto[]> => {
    const all: SpendDto[] = [];
    let before: string | null = null;
    do {
      const q: URLSearchParams = new URLSearchParams({
        ...since,
        limit: String(SPENDS_PAGE),
        ...(before ? { before } : {}),
      });
      let page: SpendsPage;
      try {
        page = await parse(await client.fetch(`/spends?${q}`, { method: 'GET' }), SpendsPageSchema);
      } catch (e) {
        /* A server of before the Spends has no such list, and nothing to put in it. */
        if (e instanceof ApiError && e.status === 404 && !before) return [];
        throw e;
      }
      all.push(...page.items);
      if (page.next === before) break;
      before = page.next;
    } while (before);
    /* One whose day was changed between two pages is on both. */
    return [...new Map(all.map((s) => [s.id, s])).values()];
  },
});
