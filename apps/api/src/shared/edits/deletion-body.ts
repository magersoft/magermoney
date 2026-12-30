import type { HonoRequest } from 'hono';

// A DELETE without a confirmation can still carry a JSON content type.
// An invalid body must not pass as an empty one.
export async function deletionBody(req: HonoRequest): Promise<unknown> {
  const text = await req.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
