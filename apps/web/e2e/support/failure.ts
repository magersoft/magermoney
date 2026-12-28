import { stripVTControlCharacters } from 'node:util';

/** Only the diagnostic kind and a locator's cardinality may reach the public log.
 * Never print the matcher, the locator itself or a generic "Received" value. */
export function failureSummary(message?: string): string {
  const text = stripVTControlCharacters(message ?? '');
  const strict = /^(?:.*?: )?strict mode violation: .* resolved to (\d{1,5}) elements:$/m.exec(
    text,
  );
  if (strict) return `strict mode, elements ${strict[1]}`;
  if (/^(?:TimeoutError:|Test timeout of |.*?: Timeout \d+ms exceeded)/.test(text))
    return 'timeout';
  if (/^(?:Error: )?expect\(/.test(text)) {
    if (/^Error: element\(s\) not found$/m.test(text)) return 'mismatch, elements 0';
    if (/^(?:Error: )?expect\(locator\)\.toHaveCount\(/.test(text)) {
      const count = /^Received:\s+(\d{1,5})$/m.exec(text);
      if (count) return `mismatch, elements ${count[1]}`;
    }
    return 'mismatch';
  }
  // A custom assertion label can precede the matcher. Its contents and
  // any values below it are private, so only classify the failure.
  if (/^expect\((?:received|locator|page)\)\./m.test(text)) return 'mismatch';
  return 'other';
}
