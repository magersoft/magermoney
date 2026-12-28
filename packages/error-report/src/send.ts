import {
  createEventEnvelope,
  createTransport,
  getEnvelopeEndpointWithUrlEncodedAuth,
  makeDsn,
} from '@sentry/core';
import { toEvent } from './event.js';
import type { ErrorRecord } from './record.js';
import { SDK } from './sdk.js';

/**
 * So many may be on their way at once, and one more is lost, though it counts as
 * told. So it is never less than what an app may tell of (`most` in `createRepeats`).
 */
const AT_ONCE = 30;

export type Send = (record: ErrorRecord) => Promise<void>;

/**
 * Sends a report, once, and never says how it went: nothing in the app may
 * depend on it. Only the envelope and the transport of the SDK are used. Its client
 * and its integrations gather by themselves the address of the page, the log of
 * the console and what was pressed, and here there is nothing to gather it.
 *
 * `undefined` without an address of the service: then nothing is ever sent.
 */
export function createSender(
  dsn: string | undefined,
  { timeout = 10_000, request = {} }: { timeout?: number; request?: RequestInit } = {},
): Send | undefined {
  const service = /^https?:\/\/\w+@/.test(dsn?.trim() ?? '') && makeDsn(dsn!.trim());
  if (!service) return undefined;
  const url = getEnvelopeEndpointWithUrlEncodedAuth(service, undefined, SDK);
  const transport = createTransport(
    { bufferSize: AT_ONCE, recordDroppedEvent: () => undefined },
    async ({ body }) => {
      const answer = await fetch(url, {
        ...request,
        method: 'POST',
        // A string: the browser then asks for no permission first.
        body: typeof body === 'string' ? body : new TextDecoder().decode(body),
        signal: AbortSignal.timeout(timeout),
      });
      await answer.body?.cancel();
      return {
        statusCode: answer.status,
        headers: {
          'x-sentry-rate-limits': answer.headers.get('x-sentry-rate-limits'),
          'retry-after': answer.headers.get('retry-after'),
        },
      };
    },
  );
  return async (record) => {
    try {
      await transport.send(createEventEnvelope(toEvent(record), service, { sdk: SDK }));
    } catch {
      /* The service is not there. The app goes on, and nothing is kept to be sent later. */
    }
  };
}
