import {
  ACCOUNT_COLORWAYS,
  AVATAR_COLORS,
  CARD_TYPES,
  EXPENSE_PERIODS,
  MARK_COLORS,
} from '@magermoney/domain';
import { COUNTRY_CODES } from '@magermoney/ui';
import { ACCOUNT_KIND_KEYS } from '../src/modules/accounts/domain/labels';
import { BUDGET_PALETTE } from '../src/modules/budgets/domain/palette';
import { LOCALES } from '../src/modules/profile/domain/profile';
import { LOCK_PROBLEMS } from '../src/modules/device-lock/application/use-lock-form';
import { goneKey, KIND_KEYS } from '../src/modules/unsaved/ui/labels';
import { NAV } from '../src/shared/layout/nav';
import { DEVICE_WAYS } from '../src/shared/privacy/device-way';
import { THEMES } from '../src/shared/theme/theme';
import type { UnsavedKind } from '../src/modules/unsaved/application/describe-unsaved';

const expiry = ['any', 'soon', 'expired'];
const plan = ['income', 'expenses', 'budgets'];
const savings = ['goals', 'assets', 'results'];

const families = {
  country: COUNTRY_CODES,
  'accounts.cardType': CARD_TYPES,
  'accounts.colorway': ACCOUNT_COLORWAYS,
  'accounts.filter.cardTypes': CARD_TYPES,
  'accounts.filter.expiry': expiry,
  'accounts.filter.expiryOption': expiry,
  'settings.profile.avatar.colors': ['none', ...AVATAR_COLORS],
  'settings.language': LOCALES,
  'marks.colors': MARK_COLORS,
  'expenses.period': EXPENSE_PERIODS,
  'dashboard.vessel': ['plan', 'gone', 'today', 'free', 'left', 'charges'],
  'dashboard.vessel.title': [
    'free',
    'missing',
    'unpaid',
    'freeToday',
    'missingToday',
    'unpaidToday',
    'planned',
    'none',
  ],
  'dashboard.vessel.state': ['ok', 'near', 'over', 'tight', 'short', 'plan', 'hidden'],
  'dashboard.vessel.pace': ['less', 'more', 'even', 'lessOn', 'moreOn', 'evenOn', 'hidden', 'cash'],
  'dashboard.vessel.payToday': ['free', 'gone'],
  'dashboard.vessel.payEarly': ['free', 'gone'],
  'dashboard.vessel.held': ['early', 'any'],
  'dashboard.vessel.why': [
    'noClose',
    'noCloseYet',
    'lateClose',
    'oldBalances',
    'neverWritten',
    'mixedDays',
    'chargesToday',
    'archivedMoney',
    'assetPrice',
    'unplaced',
    'missingInflow',
    'moreMoney',
    'inflowRecorded',
    'moreRecorded',
    'inflowUnsaved',
    'noOrder',
    'noRate',
    'notLoaded',
  ],
  'dashboard.vessel.do': [
    'close',
    'waiting',
    'balances',
    'thenClose',
    'account',
    'price',
    'inflow',
    'inflows',
    'rates',
    'plan',
  ],
  'dashboard.start': ['accounts', 'plan', 'payday'],
  'dashboard.saved': ['title', 'taken', 'changed'],
  'income.groups': ['scheduled', 'irregular'],
  'budgets.palette': BUDGET_PALETTE.map(({ key }) => key),
  'plan.tabs': plan,
  'plan.add': plan,
  'savings.tabs': savings,
  'savings.add': ['goals', 'assets'],
  'close.steps': ['balances', 'result'],
  'quick.types': ['transfer', 'expense', 'inflow', 'spend'],
  theme: THEMES,
  'lock.openBy': DEVICE_WAYS,
  'deviceWay.name': DEVICE_WAYS,
  'lockSettings.changeByDevice': DEVICE_WAYS,
  'lockSettings.problem': LOCK_PROBLEMS,
  'lockSettings.status': ['on', 'off', 'unknown'],
  'lockSettings.done': ['enabled', 'changed', 'keyAdded', 'keyRemoved', 'off', 'notEverywhere'],
  lock: ['storage', 'unfinished', 'keyGone', 'keyUnsupported', 'keyNotLoaded', 'keyRejected'],
  pinReset: ['offline', 'later', 'unreadable', 'unavailable', 'stale', 'leaving'],
};

// The dynamic sets come from what the UI can emit, independent of dictionary contents.
export const dynamicTranslationKeys = [
  ...Object.entries(families).flatMap(([prefix, values]) =>
    values.map((value) => `${prefix}.${value}`),
  ),
  ...Object.values(ACCOUNT_KIND_KEYS),
  ...Object.values(KIND_KEYS),
  ...Object.keys(KIND_KEYS).map((kind) => goneKey(kind as UnsavedKind)),
  ...NAV.map(({ label }) => label),
  'offline.notSaved',
  'offline.unanswered',
];
