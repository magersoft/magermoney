import { useI18n } from 'vue-i18n';
import { useToast } from '@magermoney/ui';
import { usePrivacy } from './index';

/**
 * The person's choice to hide amounts, as Home and Settings change it. Both
 * read and write the one state in `shared/privacy`; this only puts a failure
 * into words, because a choice that did not stick has to be said.
 *
 * `hidden` is what this tab shows, `saved` is what the device keeps. They part
 * after a reveal in this tab and after a save that failed.
 */
export function useAmountsSwitch() {
  const privacy = usePrivacy();
  const { t } = useI18n();
  const { toast } = useToast();

  /** Showing waits for a check in progress only where a PIN has a say. Hiding never waits. */
  async function ready(): Promise<void> {
    if (privacy.enabled.value && privacy.covered.value) await privacy.resume();
  }

  async function hide(next: boolean): Promise<void> {
    if (!next) await ready();
    if (!(await privacy.saveMask(next)) && privacy.failed.value)
      toast.error(t(next ? 'privacy.hideNotSaved' : 'privacy.showNotSaved'), {
        id: 'amounts-setting',
      });
  }

  return { hidden: privacy.masked, saved: privacy.saved, tabOnly: privacy.tabOnly, hide, ready };
}
