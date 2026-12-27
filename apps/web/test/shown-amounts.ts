import { config } from '@vue/test-utils';
import { beforeEach } from 'vitest';
import { bindAmountPrivacy } from '@magermoney/ui';
import { PRIVACY_KEY } from '@/shared/privacy';
import { privacyDevice } from './fixtures/privacy-tab';

/*
 * Amounts are hidden until the app says otherwise, and most tests read them.
 * A screen mounted alone also gets a tab of its own with amounts shown.
 */
beforeEach(async () => {
  bindAmountPrivacy({ hidden: () => false, label: () => '', reveal: () => '', ask: () => {} });
  config.global.provide = { [PRIVACY_KEY as symbol]: await privacyDevice().tab('test') };
});
