import enDetail from '../src/locales/account-detail.en.json';
import ruDetail from '../src/locales/account-detail.ru.json';
import enLock from '../src/locales/lock-settings.en.json';
import ruLock from '../src/locales/lock-settings.ru.json';
import enUnsaved from '../src/locales/unsaved.en.json';
import ruUnsaved from '../src/locales/unsaved.ru.json';
import enDistribute from '../src/locales/distribute.en.json';
import ruDistribute from '../src/locales/distribute.ru.json';
import enPurchase from '../src/locales/purchase.en.json';
import ruPurchase from '../src/locales/purchase.ru.json';
import enHistory from '../src/locales/history.en.json';
import ruHistory from '../src/locales/history.ru.json';
import enNotifications from '../src/locales/notifications.en.json';
import ruNotifications from '../src/locales/notifications.ru.json';
import enFunding from '../src/locales/funding.en.json';
import ruFunding from '../src/locales/funding.ru.json';
// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import enCountry from '../src/locales/country.en.json';
import ruCountry from '../src/locales/country.ru.json';
import enEntry from '../src/locales/en.json';
import ruEntry from '../src/locales/ru.json';
import enIncomeTable from '../src/locales/income-table.en.json';
import ruIncomeTable from '../src/locales/income-table.ru.json';
import enSpends from '../src/locales/spends.en.json';
import ruSpends from '../src/locales/spends.ru.json';
import enVessel from '../src/locales/vessel.en.json';
import ruVessel from '../src/locales/vessel.ru.json';
import { dynamicTranslationKeys } from './locale-families';
import { appTranslationKeys, translationReferences } from './locale-source';

type Dictionary = { [key: string]: string | Dictionary };

// The words of the vessel come with Home (`useVesselWords`), and the countries with the
// screens that name them (`useCountryWords`), not with the entry.
const ru = {
  ...ruEntry,
  accounts: { ...ruEntry.accounts, ...ruDetail.accounts },
  lockSettings: { ...ruEntry.lockSettings, ...ruLock.lockSettings },
  unsaved: {
    ...ruEntry.unsaved,
    ...ruUnsaved.unsaved,
  },
  ...ruHistory,
  ...ruPurchase,
  ...ruDistribute,
  ...ruNotifications,
  ...ruCountry,
  ...ruSpends,
  ...ruIncomeTable,
  goals: { ...ruEntry.goals, ...ruFunding.goals },
  dashboard: { ...ruEntry.dashboard, ...ruVessel.dashboard },
};
const en = {
  ...enEntry,
  accounts: { ...enEntry.accounts, ...enDetail.accounts },
  lockSettings: { ...enEntry.lockSettings, ...enLock.lockSettings },
  unsaved: {
    ...enEntry.unsaved,
    ...enUnsaved.unsaved,
  },
  ...enHistory,
  ...enPurchase,
  ...enDistribute,
  ...enNotifications,
  ...enCountry,
  ...enSpends,
  ...enIncomeTable,
  goals: { ...enEntry.goals, ...enFunding.goals },
  dashboard: { ...enEntry.dashboard, ...enVessel.dashboard },
};

function leaves(dictionary: Dictionary, prefix = ''): Map<string, string> {
  const entries = Object.entries(dictionary).flatMap(([name, value]): [string, string][] => {
    const key = prefix ? `${prefix}.${name}` : name;
    return typeof value === 'string' ? [[key, value]] : [...leaves(value, key)];
  });
  return new Map(entries);
}

function forms(message: string): string[] {
  // A pipe inside a literal interpolation, such as {'|'}, is ordinary text.
  return message.match(/(?:\{'(?:[^'\\]|\\.)*'\}|[^|])+/g) ?? [];
}

function parameters(message: string): string[] {
  const names = [...message.matchAll(/\{\s*(\w[\w$-]*)\s*\}/g)].map(([token]) =>
    token.slice(1, -1).trim(),
  );
  return [...new Set(names)].sort();
}

function translationIssues(messages: { en: Dictionary; ru: Dictionary }, used: string[]): string[] {
  const enLeaves = leaves(messages.en);
  const ruLeaves = leaves(messages.ru);
  const required = new Set([...used, ...enLeaves.keys(), ...ruLeaves.keys()]);
  const issues: string[] = [];
  for (const key of required) {
    for (const [locale, catalogue] of [
      ['en', enLeaves],
      ['ru', ruLeaves],
    ] as const) {
      const message = catalogue.get(key);
      if (message === undefined) issues.push(`${locale}:${key} missing`);
      else if (!message.trim()) issues.push(`${locale}:${key} empty`);
    }

    const english = enLeaves.get(key);
    const russian = ruLeaves.get(key);
    if (!english?.trim() || !russian?.trim()) continue;
    const enForms = forms(english);
    // English can put an explicit zero form before the singular and plural.
    // It may omit the count, but still needs the other interpolation values.
    const zero = enForms.length === 3 ? enForms.shift() : undefined;
    const signatures = new Set(
      [...enForms, ...forms(russian)].map((form) => parameters(form).join(', ')),
    );
    const withoutCount = (form: string) =>
      parameters(form)
        .filter((name) => name !== 'n' && name !== 'count')
        .join(', ');
    if (zero !== undefined && withoutCount(zero) !== withoutCount(enForms[0] ?? '')) {
      issues.push(`${key} zero form parameter mismatch`);
    }
    if (signatures.size > 1) issues.push(`${key} parameter mismatch`);
  }
  return issues;
}

describe('locale messages', () => {
  it.each([ruEntry, enEntry])(
    'keeps the account route title before the journal loads',
    ({ accounts }) => {
      expect(accounts.detailTitle).toBeTruthy();
      expect(accounts).not.toHaveProperty('detail');
    },
  );
  it.each([ruEntry, enEntry])(
    'keeps only the settings row and route title before PIN setup',
    ({ lockSettings }) => {
      expect(Object.keys(lockSettings).sort()).toEqual(['row', 'status', 'title']);
    },
  );
  it.each([ruEntry, enEntry])(
    'keeps the notice and fallback available before the refused list loads',
    ({ unsaved, errors }) => {
      expect(unsaved.notice).toBeTruthy();
      expect(unsaved.failed).toBeTruthy();
      expect(errors.spendsReadOnly).toBeTruthy();
      expect(unsaved).not.toHaveProperty('moved');
      expect(unsaved).not.toHaveProperty('kind');
    },
  );

  it.each([
    { label: 'application dictionaries', messages: { ru, en } },
    {
      label: 'positional and named interpolation',
      messages: {
        ru: { section: 'Раздел {1}', mixed: 'Раздел {0} для {name}' },
        en: { section: 'Section {1}', mixed: 'Section {0} for {name}' },
      },
    },
  ])('compiles messages in $label', ({ messages }) => {
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      fallbackLocale: false,
      messages,
    });
    const compilerErrors = vi.spyOn(console, 'error');
    try {
      for (const locale of ['ru', 'en'] as const) {
        for (const [key, message] of leaves(messages[locale])) {
          const list: string[] = [];
          const named: Record<string, string> = {};
          for (const parameter of parameters(message)) {
            if (/^\d+$/.test(parameter)) list[Number(parameter)] = 'fixture';
            else named[parameter] = 'fixture';
          }
          i18n.global.t(key, list, { locale, named });
        }
      }
      expect(compilerErrors).not.toHaveBeenCalled();
    } finally {
      compilerErrors.mockRestore();
    }
  });

  it('still rejects a missing positional value', () => {
    const { t } = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { section: 'Section {0}' } },
    }).global;
    expect(() => t('section', [])).toThrow('Missing translation parameter en:section {0}');
  });

  it('covers literal calls and dynamic families with non-empty, matching messages', () => {
    expect(
      translationIssues({ en, ru }, [
        ...appTranslationKeys(),
        ...dynamicTranslationKeys,
        ...[
          'fixed',
          'expenses',
          'income',
          'issue.source',
          'issue.rate',
          'issue.empty',
          'issue.pending',
          'issue.split',
        ].map((key) => 'goals.' + key),
      ]),
    ).toEqual([]);
  });

  const fixture = (source: string) => translationReferences('Fixture.vue', source);
  const used = fixture(
    `<template><p :title="t('used.title')">{{ translate('used.body') }}</p></template>`,
  );
  const complete = { used: { title: 'Title {name}', body: 'Body' } };

  it('reports a key missing only in English', () => {
    expect(
      translationIssues({ en: { used: { title: 'Title {name}' } }, ru: complete }, used),
    ).toEqual(['en:used.body missing']);
  });

  it('reports a referenced key missing in both dictionaries', () => {
    const incomplete = { used: { title: 'Title {name}' } };
    expect(translationIssues({ en: incomplete, ru: incomplete }, used)).toEqual([
      'en:used.body missing',
      'ru:used.body missing',
    ]);
  });

  it('reports a parameter dropped from just one plural form', () => {
    expect(
      translationIssues(
        {
          en: { count: '{n} item for {name} | {n} items for {name}' },
          ru: { count: '{n} вещь для {name} | {n} вещи | {n} вещей для {name}' },
        },
        ['count'],
      ),
    ).toEqual(['count parameter mismatch']);
  });

  it('allows an explicit English zero form to omit the count', () => {
    const messages = {
      en: { count: 'No accounts | {n} account | {n} accounts' },
      ru: { count: '{n} счёт | {n} счёта | {n} счетов' },
    };
    expect(translationIssues(messages, ['count'])).toEqual([]);
    const { t } = createI18n({ legacy: false, locale: 'en', messages }).global;
    expect(t('count', 0)).toBe('No accounts');
  });

  it('reports a whitespace-only value even when key sets match', () => {
    expect(
      translationIssues({ en: { status: '  ' }, ru: { status: 'Ready' } }, ['status']),
    ).toEqual(['en:status empty']);
  });
});

describe('the same terms on the screen and in its accessible names', () => {
  it.each([ru, en])('names the display currency consistently', (words) => {
    const display = words.settings.display.label;
    expect(words.a11y.displayCurrency).toBe(display);
    expect(words.rates.display).toBe(display);
    expect(words.rates.asOf).toContain(display);
    expect(words.currencies.main).not.toBe(display);
  });

  it.each([
    [ru, 'На счетах', 'Записать перевод'],
    [en, 'In accounts', 'Record transfer'],
  ] as const)(
    'uses the account total across screens and records an existing transfer',
    (words, total, transfer) => {
      expect.soft(words.accounts.total).toBe(total);
      expect.soft(words.results.capital.onAccounts).toBe(total);
      expect.soft(words.close.result.capital).toBe(total);
      expect.soft(words.results.table.capital).toBe(total);
      expect.soft(words.transfers.save).toBe(transfer);
    },
  );

  it('does not present a stored quote as a live API response', () => {
    for (const words of [ru, en]) expect.soft(words.rates.hint).not.toContain('API');
  });
});

describe('retrying a read across screens', () => {
  it.each([ru, en])(
    'keeps the retry action and the object of a failed read consistent',
    (words) => {
      const { accounts, assets, budgets, close, dashboard, expenses, firstRun, goals, results } =
        words;
      for (const screen of [
        accounts,
        assets,
        budgets,
        close,
        dashboard,
        expenses,
        goals,
        results,
      ]) {
        expect.soft(screen.error.retry).toBe(words.readState.retry);
      }
      for (const retry of [
        accounts.offline.retry,
        accounts.detail.journalRetry,
        dashboard.offline.retry,
      ]) {
        expect.soft(retry).toBe(words.readState.retry);
      }
      expect.soft(firstRun.accounts.failed).toBe(accounts.error.title);
      expect.soft(firstRun.goal.failed).toBe(goals.error.title);
      expect.soft(firstRun.budget.failed).toBe(budgets.error.title);
    },
  );
});

describe('reviewed interface vocabulary', () => {
  it('uses typographic apostrophes and short negatives in English', () => {
    const issues = [...leaves(en)]
      .filter(([, text]) =>
        /'|\b(?:cannot|(?:could|can|did|do|does|was|were|is|are|will|has|had|have) not)\b/i.test(
          text.replaceAll("{'@'}", '@'),
        ),
      )
      .map(([key]) => key);
    expect(issues).toEqual([]);
  });

  it('uses the same words for choices, linked accounts and connectivity', () => {
    expect(
      [...leaves(en).values()].filter((text) =>
        /\b(?:pick|the sheet|no network|you’re offline|device unlock)\b/i.test(text),
      ),
    ).toEqual([]);
    expect(en.pinReset.retry).toBe(en.readState.retry);
    expect(en.pinReset.notRemoved).toContain('“Retry”');
    expect(en.firstRun.unconfirmed.retry).toBe(en.readState.retry);
    expect(en.lock.keyUnsupported).toContain('right now');
    expect(en.privacy.settingHint).toContain('this device only');
    expect(ru.privacy.settingHint).toContain('только на этом устройстве');
    expect(ru.connection.offline).toBe('Нет связи.');
    expect(
      [...leaves(ru).values()].filter((text) => /пересн|пересъ|финансиру|переоценить/i.test(text)),
    ).toEqual([]);
    expect(ru.close.retake).toBe('Закрыть заново');
    expect(ru.goals.funding).toBe('Привязанные счета');
  });

  it('allows for a partial cache when calculating a closed month offline', () => {
    expect(en.results.offline.body).toContain('Some data for these dates is missing');
    expect(en.results.table.waiting).toContain('inflows or exchange rates');
  });

  it('names every reason an account may have to be archived instead', () => {
    for (const phrase of ['перевод', 'поступлен', 'закрыт'])
      expect(ru.accounts.detail.deleteBody).toContain(phrase);
    for (const phrase of ['transfer', 'inflow', 'closed month'])
      expect(en.accounts.detail.deleteBody).toContain(phrase);
  });
});

it('calls unsaved entries the same thing on the notice and when the list cannot open', () => {
  for (const text of [en.unsaved.notice, en.unsaved.description, en.unsaved.kept])
    expect(text).toContain('entries');
});
