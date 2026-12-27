import { useI18n } from 'vue-i18n';
import { useToast } from '@magermoney/ui';
import { usePrivacy } from './index';

/**
 * The person's choice to hide amounts, as Home and Settings change it. Both
 * read and write the one state in `shared/privacy`; this only puts a failure
 * into words, because a choice that did not stick has to be said.
 */
export function useAmountsSwitch() {
  const privacy = usePrivacy();
  const { t } = useI18n();
  const { toast } = useToast();
  const problem = (key: string) => toast.error(t(key), { id: 'amounts-setting' });

  /** An unreadable setting covers amounts. Asking again is the way to read it again. */
  async function readable(): Promise<boolean> {
    if (privacy.covered.value) await privacy.resume();
    if (!privacy.covered.value) return true;
    if (privacy.failed.value) problem('privacy.unreadable');
    return false;
  }

  async function hide(next: boolean): Promise<void> {
    if (!(await readable())) return;
    if (!(await privacy.saveMask(next)) && privacy.failed.value)
      problem(next ? 'privacy.hideNotSaved' : 'privacy.showNotSaved');
  }

  return { hidden: privacy.masked, hide, readable };
}
