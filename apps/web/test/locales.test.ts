// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { dynamicTranslationKeys } from './locale-families';
import { appTranslationReferences, translationReferences } from './locale-source';

type Dictionary = { [key: string]: string | Dictionary };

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
    const signatures = new Set(
      [...forms(english), ...forms(russian)].map((form) => parameters(form).join(', ')),
    );
    if (signatures.size > 1) issues.push(`${key} parameter mismatch`);
  }
  return issues;
}

describe('locale messages', () => {
  it('compiles every key in both locales without a linked-message or interpolation error', () => {
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      fallbackLocale: false,
      messages: { ru, en },
    });
    const compilerErrors = vi.spyOn(console, 'error');
    try {
      for (const [locale, messages] of [
        ['ru', ru],
        ['en', en],
      ] as const) {
        for (const key of leaves(messages).keys()) {
          i18n.global.t(key, {}, { locale });
        }
      }
      expect(compilerErrors).not.toHaveBeenCalled();
    } finally {
      compilerErrors.mockRestore();
    }
  });

  it('covers literal calls and dynamic families with non-empty, matching messages', () => {
    const references = appTranslationReferences();
    expect(
      translationIssues({ en, ru }, [
        ...references.flatMap(({ keys }) => keys),
        ...dynamicTranslationKeys,
      ]),
    ).toEqual([]);

    const messages = leaves(en);
    const missingParameters = references.flatMap(({ calls }) =>
      calls.flatMap(({ key, supplied }) =>
        parameters(messages.get(key) ?? '')
          .filter((parameter) => !supplied.includes(parameter))
          .map((parameter) => `${key} needs {${parameter}}`),
      ),
    );
    expect(missingParameters).toEqual([]);
  });

  const fixture = (source: string) => translationReferences('Fixture.vue', source).keys;
  const used = fixture(
    `<template><p :title="t('used.title')">{{ $t('used.body') }}</p></template>`,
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

  it('reports a whitespace-only value even when key sets match', () => {
    expect(
      translationIssues({ en: { status: '  ' }, ru: { status: 'Ready' } }, ['status']),
    ).toEqual(['en:status empty']);
  });
});
