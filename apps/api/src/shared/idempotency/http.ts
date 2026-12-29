import type { Context } from 'hono';
import type { Result } from 'neverthrow';
import {
  ErrorDtoSchema,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  SavedBeforeSchema,
} from '@magermoney/contracts';
import type { AppEnv } from '../../app.js';
import { toHttpError, type AppError } from '../errors/http.js';
import { fingerprint, once, type OnceDeps, type WriteDeps } from './once.js';

/** The answer a create route documents on top of its own: the key was used for another request. */
export const ONCE_ERRORS = {
  422: {
    description: 'Idempotency-Key already used for a different request',
    content: { 'application/json': { schema: ErrorDtoSchema } },
  },
};

/** How long ago it was written is another number at every try of one and the same write. */
const asked = (body: unknown): unknown =>
  typeof body === 'object' && body !== null && 'written' in body
    ? { ...body, written: undefined }
    : body;

/**
 * Answers a create, at most once per `Idempotency-Key`. Without the header the
 * create runs as it always has. The route validates the header's format; the
 * body passed here is the validated input, so key order and stripped fields
 * never make two copies of one request look different.
 */
export async function createOnce<T>(
  c: Context<AppEnv>,
  deps: OnceDeps,
  body: unknown,
  run: (tx: WriteDeps) => Promise<Result<T, AppError>>,
) {
  const answer = (result: Result<T, AppError>) =>
    result.match(
      (dto) => c.json(dto, 201),
      (e) => {
        const h = toHttpError(e);
        return c.json(h.body, h.status as 400);
      },
    );

  const key = c.req.header(IDEMPOTENCY_KEY_HEADER);
  if (key === undefined) return answer(await run({ uow: deps.uow, repos: deps.repos }));

  const outcome = await once(
    deps,
    { userId: c.var.userId, key, fingerprint: fingerprint(c.req.method, c.req.path, asked(body)) },
    201,
    run,
  );
  switch (outcome.kind) {
    case 'ran':
      return answer(outcome.result);
    case 'replayed':
      c.header(IDEMPOTENT_REPLAYED_HEADER, 'true');
      // Only a success is ever stored, so the replay is the 201 and the DTO the create answered.
      return c.json(outcome.response.body as T, 201);
    case 'reused':
      return c.json(
        {
          code: 'idempotency_key_reused',
          message: 'This Idempotency-Key was already used for a different request',
          // Which record that was, so that the person can go to it. The schema drops the rest.
          saved: SavedBeforeSchema.safeParse(outcome.response?.body).data,
        },
        422,
      );
    case 'in_progress':
      return c.json(
        {
          code: 'idempotency_key_in_progress',
          message: 'A request with this Idempotency-Key is still being processed; retry shortly',
        },
        409,
      );
  }
}
