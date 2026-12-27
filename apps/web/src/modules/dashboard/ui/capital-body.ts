import { currencyFill } from '@magermoney/ui';
import type { ShaftBody, ShaftTint } from '@/shared/shaft';
import { ASSETS, type CapitalComposition } from '../application/compose-capital';

/** The owned things are not a currency, so their disc is bare metal. */
export const ASSETS_TINT: ShaftTint = { l: 0.7, c: 0.012, h: 265 };

export const partTint = (id: string): ShaftTint => (id === ASSETS ? ASSETS_TINT : currencyFill(id));

/**
 * The capital as a body on the shaft: one disc for each currency, as thick as
 * its share, in the colour of its cards. The shares become floats here and only
 * here, for drawing (ADR 0001).
 */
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
