/**
 * What a request asks to write, without how long ago it was written: that is another
 * number at every try, and no part of what an `Idempotency-Key` remembers (ADR 0008).
 */
export function typedBody(body: unknown): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { written: _w, ...typed } = JSON.parse(String(body)) as Record<string, unknown>;
  return typed;
}
