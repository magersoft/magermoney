import {
  SnapshotDtoSchema,
  type CloseMonthInput,
  type RetakeInput,
  type SnapshotDto,
} from '@magermoney/contracts';
import { listOf, parse, type ApiClient } from '@/shared/api/client';
import { versionHeader } from '@/shared/api/edits';
import { idempotencyHeaders } from '@/shared/api/idempotency';

const snapshots = listOf(SnapshotDtoSchema);

export const snapshotsApi = (client: ApiClient) => ({
  list: async (): Promise<SnapshotDto[]> =>
    parse(await client.fetch('/snapshots', { method: 'GET' }), snapshots),
  /** A create, so it carries the intent's key (ADR 0007): a repeat after a lost answer gets the first Snapshot back. */
  close: async (input: CloseMonthInput, idempotencyKey?: string): Promise<SnapshotDto> =>
    parse(
      await client.fetch('/snapshots', {
        method: 'POST',
        headers: idempotencyHeaders(idempotencyKey),
        body: JSON.stringify(input),
      }),
      SnapshotDtoSchema,
    ),
  /** Adds no row, so it takes no key. */
  retake: async (id: string, input: RetakeInput, version?: string): Promise<SnapshotDto> =>
    parse(
      await client.fetch(`/snapshots/${id}/retake`, {
        method: 'POST',
        headers: versionHeader(version),
        body: JSON.stringify(input),
      }),
      SnapshotDtoSchema,
    ),
});
