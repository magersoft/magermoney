import { err, ok, type Result } from 'neverthrow';
import type { Repos } from '../../../app.js';
import { ValidationError } from '../../../shared/errors/http.js';

/**
 * Says whether a record may be written in this currency: one of the person's
 * own (ADR 0006). Rates come for those alone, so a record in any other has no
 * place in a total.
 *
 * Call it inside the unit of work that writes, before its first write. The
 * currency then stays on the list until that transaction ends:
 * `disconnectCurrency` waits for it and counts the record it wrote, or has gone
 * first, and there is nothing here to hold.
 *
 * `current` is for a record that exists: the currency it is in now, or null
 * when it does not hold one. A record may be in a currency that has left the
 * list, and keeping it there is no reason to refuse an edit. It is read only
 * after the list has answered, so a currency the record has just left is not
 * taken for its own.
 */
export async function enterCurrency(
  repos: Pick<Repos, 'userCurrencies'>,
  userId: string,
  code: string,
  current?: () => Promise<string | null | undefined>,
): Promise<Result<void, ValidationError>> {
  if (await repos.userCurrencies.hold(userId, code)) return ok(undefined);
  if (current && (await current()) === code) return ok(undefined);
  return err(new ValidationError(`Add ${code} to your currencies first`, 'CURRENCY_NOT_CONNECTED'));
}
