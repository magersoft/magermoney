import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createI18n } from 'vue-i18n';
import { Toaster, useToast } from '@magermoney/ui';
import ru from '../src/locales/ru.json';
import { ApiError } from '../src/shared/api/client.js';
import { errorKeyFor } from '../src/shared/api/error-messages.js';
import { amountsSwitch } from './fixtures/hidden-amounts.js';

const SRC = resolve(import.meta.dirname, '../src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.(ts|vue)$/.test(f))
  .map((f) => ({ name: f, code: readFileSync(join(SRC, f), 'utf8') }));

/**
 * A refusal over amounts is worded by whether they are shown, and they may be
 * hidden while it is still on the screen or in a live region. So the failure is
 * kept and never its words.
 */
describe('the words of a refusal', () => {
  it('are put together where they are shown, on every screen', () => {
    const kept = files.flatMap(({ name, code }) =>
      [...code.matchAll(/(toast(\.\w+)?\(|\.value = )\s*t\(\s*errorKey\w+\(/g)].map(
        ([found]) => `${name}: ${found}`,
      ),
    );
    expect(kept).toEqual([]);
  });

  describe('in a toast already on the screen', () => {
    afterEach(() => {
      vi.useRealTimers();
      document.body.innerHTML = '';
    });

    it('go when amounts are hidden', async () => {
      const hidden = amountsSwitch();
      const { t } = createI18n({ legacy: false, locale: 'ru', messages: { ru } }).global;
      const w = mount(Toaster, { attachTo: document.body });
      const e = new ApiError(422, 'INSUFFICIENT_FUNDS', 'no');
      useToast().toast(() => t(errorKeyFor(e, 'transfers.failed')));
      await vi.waitFor(() =>
        expect(document.body.textContent).toContain(ru.errors.insufficientFunds),
      );

      hidden.value = true;
      await nextTick();
      expect(document.body.textContent).toContain(ru.errors.amountsHidden);
      expect(document.body.innerHTML).not.toContain(ru.errors.insufficientFunds);
      w.unmount();
    });
  });
});
