import { beforeAll } from 'vitest';

/**
 * What weighs a refused edit and what asks about it are fetched when they are needed. Here
 * they have come already, so a test does not depend on how fast the machine reads the file.
 */
beforeAll(async () => {
  await import('../../src/shared/api/edit-conflict.js');
  await import('../../src/shared/forms/changed-question.js');
  await import('../../src/shared/forms/delete-dialog.js');
});
