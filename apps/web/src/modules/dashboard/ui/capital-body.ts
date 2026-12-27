import { currencyFill } from '@magermoney/ui';
import type { SinceClose } from '@/modules/snapshots';
import { sinceCloseBody, STEEL, type ShaftBody, type ShaftTint } from '@/shared/shaft';
import { ASSETS, type CapitalComposition } from '../application/compose-capital';

/** The owned things are not a currency, so their disc is bare metal. */
export const partTint = (id: string): ShaftTint => (id === ASSETS ? STEEL : currencyFill(id));

/*
 * The shares and sizes become floats here and only here, for drawing (ADR 0001).
 */

/** The capital by what it is held in: a disc for each currency, as thick as its share, in its card's colour. */
export function capitalBody({ parts }: CapitalComposition): ShaftBody {
  return {
    kind: 'shares',
    discs: parts.map((p) => ({
      id: p.id,
      weight: p.share.toNumber(),
      tint: partTint(p.id),
      knurled: p.currency?.kind === 'crypto',
    })),
  };
}

/** The capital by how it got here from the last close. */
export const changeBody = (since: SinceClose) =>
  sinceCloseBody({
    before: since.before.amount.toNumber(),
    saved: (since.parts?.saved ?? since.change).amount.toNumber(),
    rates: since.parts?.rates.amount.toNumber() ?? 0,
    closes: since.closes.slice(0, -1).map((m) => m.amount.toNumber()),
  });
