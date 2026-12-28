import { z } from '@hono/zod-openapi';

/**
 * The header a change of a record carries to say which version of it the person
 * saw. If the record has changed since, the API writes nothing and answers with
 * the record as it is (ADR 0031). Optional: without it a change is written over
 * whatever is there, as the apps that know no versions expect.
 */
export const RECORD_VERSION_HEADER = 'record-version';

/** Said of a record that was not there: a manual rate for a day that had none. */
export const NO_RECORD = 'none';

/** Why a change was not written: the record is not the one the person saw. */
export const RECORD_CHANGED = 'record_changed';

/**
 * Which state of the record this is. Two of them are only ever compared for being
 * the same one; what is in the string is the API's own business. Absent in an
 * answer of an API that predates it.
 */
export const VersionSchema = z.string().max(64).openapi({
  description: 'Send it back as `Record-Version` with a change of this record.',
  example: '748213',
});
export const versioned = { version: VersionSchema.optional() };
/**
 * For a record that shows an amount kept in a row of its own: the balance of an account,
 * the value of an asset. `version` knows nothing of a new one, and what is deleted goes
 * with its amount, so a deletion says this one instead.
 */
export const versionedWithAmount = {
  ...versioned,
  versionWithAmount: VersionSchema.optional().openapi({
    description: 'Send it back as `Record-Version` with a deletion of this record.',
    example: '748213.748214',
  }),
};

export const RecordVersionHeaderSchema = z.object({
  [RECORD_VERSION_HEADER]: VersionSchema.min(1)
    .optional()
    .openapi({
      description:
        `The \`version\` of the record as the person saw it, or \`${NO_RECORD}\` where there was no record. ` +
        `Another one now is 409 ${RECORD_CHANGED} with the record as it is in \`current\`, ` +
        'unless it already reads as this change asks.',
      example: '748213',
    }),
});
