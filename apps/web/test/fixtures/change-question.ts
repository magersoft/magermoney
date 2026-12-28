import { beforeAll } from 'vitest';

/**
 * The question about a record changed elsewhere is fetched when it is needed. Here it
 * has come already, so a test does not depend on how fast the machine reads the file.
 */
beforeAll(async () => {
  await import('../../src/shared/forms/changed-question.js');
});
