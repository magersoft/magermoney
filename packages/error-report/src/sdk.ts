import { SDK_VERSION } from '@sentry/core';

/** `never`: the service does not write down the address of the connection a report came by. */
export const SDK = {
  name: 'magermoney.error-report',
  version: SDK_VERSION,
  settings: { infer_ip: 'never' as const },
};
