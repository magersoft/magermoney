/**
 * What a report may say in words. An error may carry anything: Postgres and zod
 * quote what was typed, and a name or a code is a property like any other. So
 * nothing is passed on because it looks harmless. It is one of these, or it is
 * left out.
 */

const TYPES = new Set([
  'Error',
  'AggregateError',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
  // The browser's own (DOMException).
  'AbortError',
  'ConstraintError',
  'DataCloneError',
  'DataError',
  'InvalidAccessError',
  'InvalidStateError',
  'NetworkError',
  'NotAllowedError',
  'NotFoundError',
  'NotReadableError',
  'NotSupportedError',
  'OperationError',
  'QuotaExceededError',
  'ReadOnlyError',
  'SecurityError',
  'TimeoutError',
  'TransactionInactiveError',
  'UnknownError',
  'VersionError',
  // The libraries'.
  'JOSEError',
  'PostgresError',
  'ZodError',
  // Ours (`test/error-names.test.ts` of each app keeps the list whole).
  'ApiError',
  'PushUnavailable',
  'BuiltOnRefusedError',
  'CacheUnavailable',
  'ConflictError',
  'CurrencyMismatchError',
  'DeletionUnknownError',
  'DomainError',
  'ForeignWriteError',
  'InflowError',
  'InsufficientFundsError',
  'InvalidAmountError',
  'InvalidPrivacyRecord',
  'InvalidResponse',
  'NoAnswerError',
  'NotSentError',
  'OwnerNotSignedInError',
  'PartialOrderError',
  'ProviderError',
  'QueueTimeoutError',
  'RateMissingError',
  'RecordChangedError',
  'SavedBeforeError',
  'SilentWriteError',
  'StaleCredential',
  'StorageTimeoutError',
  'TransferError',
  'UnauthorizedError',
  'UnknownCurrencyError',
  'UnreplayableWriteError',
  'UnsentRowError',
  'ValidationError',
]);

const MESSAGES = new Set([
  // Said by the app where it goes on after a failure (`caught`).
  'A file of the app did not load',
  'A write parked offline has no code to send it in this release',
  'Could not replay the writes made offline',
  'Could not restore the device cache',
  'Could not restore the session',
  'Could not save the cache on the device',
  'Could not take a turn at sending the writes',
  'Device cache unavailable',
  'Failed to clear a client cache',
  'The stored cache is damaged',
  // Constant texts of errors.
  'Device storage timed out',
  'Late database connection',
  'Service worker changed',
  'Unsafe API cache',
  'Maximum call stack size exceeded',
  'Maximum call stack size exceeded.',
]);

const CODES = new Set([
  'INTERNAL',
  'MALFORMED_RESPONSE',
  'PROVIDER_FAILED',
  // Of node and of the Postgres client: the database cannot be reached.
  'CONNECTION_CLOSED',
  'CONNECTION_DESTROYED',
  'CONNECTION_ENDED',
  'CONNECT_TIMEOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'ETIMEDOUT',
]);

const ENVIRONMENTS = new Set(['production', 'preview', 'development', 'test', 'local']);

const oneOf =
  (list: ReadonlySet<string>) =>
  (value: unknown): string | undefined =>
    typeof value === 'string' && list.has(value) ? value : undefined;

export const knownType = oneOf(TYPES);
export const knownMessage = oneOf(MESSAGES);
export const knownEnvironment = (value: unknown) => oneOf(ENVIRONMENTS)(value) ?? 'unknown';

/** An API code, a status the server answered with, or a class of the SQL standard. */
export function knownCode(value: unknown, type?: string): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (CODES.has(value) || /^HTTP_5\d\d$/.test(value)) return value;
  return type === 'PostgresError' && /^[0-9A-Z]{5}$/.test(value) ? value : undefined;
}

/** The commit, or `local` for a build that has none. */
export const knownRelease = (value: string): string =>
  /^[0-9a-f]{7,40}$|^local$/.test(value) ? value : 'unknown';

/** The pattern of an address and never an address: words and `:names`, no digits. */
export const knownRoute = (value: string | undefined): string | undefined =>
  value && /^\/$|^(\/:?[a-zA-Z_-]+\??)+$/.test(value) ? value : undefined;
