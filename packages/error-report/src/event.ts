import type { Event } from '@sentry/core';
import type { Frame } from './frames.js';
import type { ErrorRecord } from './record.js';
import { SDK } from './sdk.js';

/** The hash in a file's name changes with every release, and the place is what matters. */
const place = ({ file, line, column }: Frame): string =>
  [file.replace(/-[\w-]{8}\.js$/, '.js'), line, column]
    .filter((part) => part !== undefined)
    .join(':');

/** What makes two failures one. Without a place in the code the screen has to do. */
export const fingerprint = ({
  app,
  type,
  code,
  cacheError,
  message,
  route,
  frames,
}: ErrorRecord): string[] =>
  [
    app,
    type,
    code,
    cacheError !== type ? cacheError : undefined,
    message,
    ...(frames.length ? frames.slice(0, 2).map(place) : [route]),
  ].filter((part) => part !== undefined);

/** The record in the words of the service. */
export function toEvent(record: ErrorRecord): Event & { event_id: string } {
  const { app, release, environment, at, type, code, message, route, browser, frames } = record;
  return {
    event_id: crypto.randomUUID().replaceAll('-', ''),
    platform: app === 'web' ? 'javascript' : 'node',
    level: 'error',
    timestamp: at / 1000,
    release,
    environment,
    ...(route && { transaction: route }),
    /*
     * The service looks up the city and the provider of whoever sends a report by
     * the address of the connection, also where storing addresses is turned off.
     * It leaves alone what a report says itself, so ours says that there is nothing.
     */
    tags: {
      app,
      ...(code && { code }),
      ...(record.cacheError && { cache_error: record.cacheError }),
      'client.as.number': '0',
    },
    user: { geo: { region: 'not collected' } },
    fingerprint: fingerprint(record),
    exception: {
      values: [
        {
          type,
          ...(message && { value: message }),
          ...(frames.length > 0 && {
            stacktrace: {
              // The service wants the innermost last. `app://` is no address, so it fetches nothing.
              frames: frames.toReversed().map(({ file, line, column }) => ({
                filename: `app:///${file}`,
                ...(line !== undefined && { lineno: line }),
                ...(column !== undefined && { colno: column }),
                in_app: true,
              })),
            },
          }),
        },
      ],
    },
    ...(browser && {
      contexts: {
        browser: {
          type: 'browser',
          name: browser.engine,
          ...(browser.version && { version: browser.version }),
        },
      },
    }),
    sdk: SDK,
  };
}
