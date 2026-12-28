import { err, ok, type Result } from 'neverthrow';
import type { Clock } from '@magermoney/domain';
import type { ValuationDto, ValuationInput, UpdateValuationInput } from '@magermoney/contracts';
import type { Repos } from '../../../app.js';
import type { UnitOfWork } from '../../../shared/db/unit-of-work.js';
import { ConflictError, NotFoundError } from '../../../shared/errors/http.js';
import { toValuationDto } from './dto.js';
import type { ValuationPatch } from './valuation-repository.js';

export interface ValuationDeps {
  /** The asset is held while its journal is written: its worth is what a deletion is decided over. */
  uow: UnitOfWork<Repos>;
  repos: Pick<Repos, 'assets' | 'valuations'>;
  clock: Clock;
}
export type ValuationFailure = NotFoundError | ConflictError;

const DUPLICATE = new ConflictError(
  'valuation_exists',
  'That asset already carries a valuation for that day',
);

/** 404s rather than serving an empty journal for an asset that is not the user's. */
export const listValuations =
  (deps: ValuationDeps) =>
  async (userId: string, assetId: string): Promise<Result<ValuationDto[], NotFoundError>> => {
    if (!(await deps.repos.assets.findById(userId, assetId)))
      return err(new NotFoundError('asset'));
    return ok((await deps.repos.valuations.list(userId, assetId)).map(toValuationDto));
  };

/**
 * Holds the asset a worth belongs to. A deleted asset takes no new worth: it is out of the
 * list, and nobody would see what became of the amount.
 */
const assetFor = async (
  repos: Repos,
  userId: string,
  assetId: string,
): Promise<Result<void, NotFoundError>> => {
  const asset = await repos.assets.lock(userId, assetId);
  return asset?.archivedAt === null ? ok(undefined) : err(new NotFoundError('asset', 'asset_gone'));
};

export const addValuation =
  (deps: ValuationDeps) =>
  (
    userId: string,
    assetId: string,
    input: ValuationInput,
  ): Promise<Result<ValuationDto, ValuationFailure>> =>
    deps.uow(async (repos): Promise<Result<ValuationDto, ValuationFailure>> => {
      const asset = await assetFor(repos, userId, assetId);
      if (asset.isErr()) return err(asset.error);
      const row = await repos.valuations.insert(userId, {
        assetId,
        value: input.value,
        valuedOn: input.valuedOn ?? deps.clock.today(),
      });
      return row ? ok(toValuationDto(row)) : err(DUPLICATE);
    });

export const updateValuation =
  (deps: ValuationDeps) =>
  (
    userId: string,
    id: string,
    input: UpdateValuationInput,
  ): Promise<Result<ValuationDto, ValuationFailure>> =>
    deps.uow(async (repos): Promise<Result<ValuationDto, ValuationFailure>> => {
      const known = await repos.valuations.findById(userId, id);
      if (!known) return err(new NotFoundError('valuation'));
      const asset = await assetFor(repos, userId, known.assetId);
      if (asset.isErr()) return err(asset.error);
      // Gone while the asset was waited for: that is not a second worth on one day.
      if (!(await repos.valuations.findById(userId, id)))
        return err(new NotFoundError('valuation'));
      const patch: ValuationPatch = {};
      if (input.value !== undefined) patch.value = input.value;
      if (input.valuedOn !== undefined) patch.valuedOn = input.valuedOn;
      const row = await repos.valuations.update(userId, id, patch);
      return row ? ok(toValuationDto(row)) : err(DUPLICATE);
    });

export const deleteValuation =
  (deps: ValuationDeps) =>
  (userId: string, id: string): Promise<Result<void, NotFoundError>> =>
    deps.uow(async (repos): Promise<Result<void, NotFoundError>> => {
      const known = await repos.valuations.findById(userId, id);
      if (known) await repos.assets.lock(userId, known.assetId);
      return (await repos.valuations.delete(userId, id))
        ? ok(undefined)
        : err(new NotFoundError('valuation'));
    });
