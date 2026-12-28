import { useI18n } from 'vue-i18n';
import type { AccountDto } from '@magermoney/contracts';
import { balanceAge } from './balance-age';

/** «Обновлён 12 дней назад»: how long ago a balance was written down, the same words wherever it is said. */
export function useUpdatedWords(): (account: AccountDto) => string {
  const { t } = useI18n();
  return (account) => {
    const days = balanceAge(account);
    if (days === null) return t('accounts.balance.neverUpdated');
    return days === 0
      ? t('accounts.balance.updatedToday')
      : t('accounts.balance.updatedAgo', { n: days }, days);
  };
}
