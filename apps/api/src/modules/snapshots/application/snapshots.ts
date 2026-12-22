import type { SnapshotDto } from '@magermoney/contracts';
import type { Repos } from '../../../app.js';
import { toSnapshotDto } from './dto.js';

/** Every month the person closed or imported, with what it froze, by month. A few dozen at most. */
export const listSnapshots =
  (repos: Pick<Repos, 'snapshots'>) =>
  async (userId: string): Promise<SnapshotDto[]> =>
    (await repos.snapshots.list(userId)).map(toSnapshotDto);
