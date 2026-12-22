import type { SnapshotDto } from '@magermoney/contracts';
import type { SnapshotRow } from './snapshot-repository.js';

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const toSnapshotDto = ({ userId: _u, ...row }: SnapshotRow): SnapshotDto => row;
