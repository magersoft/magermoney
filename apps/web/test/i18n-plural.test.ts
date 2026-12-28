import { describe, expect, it } from 'vitest';
import { createI18n } from 'vue-i18n';
import { i18n, ruPlural } from '../src/app/i18n.js';

describe('ruPlural', () => {
  const t = createI18n({
    legacy: false,
    locale: 'ru',
    pluralRules: { ru: ruPlural },
    messages: { ru: { days: '{n} день | {n} дня | {n} дней', items: 'штука | штуки' } },
  }).global.t;

  it('picks one, few or many the way Russian counts', () => {
    const cases: [number, string][] = [
      [0, '0 дней'],
      [1, '1 день'],
      [2, '2 дня'],
      [4, '4 дня'],
      [5, '5 дней'],
      [11, '11 дней'],
      [12, '12 дней'],
      [14, '14 дней'],
      [21, '21 день'],
      [22, '22 дня'],
      [25, '25 дней'],
      [101, '101 день'],
      [111, '111 дней'],
    ];
    for (const [n, text] of cases) expect(t('days', { n }, n)).toBe(text);
  });
  it('leaves a two-form message to the default rule', () => {
    expect(ruPlural(1, 2)).toBe(0);
    expect(ruPlural(5, 2)).toBe(1);
  });
});

describe('plural messages in the app', () => {
  it.each([
    [0, '0 счетов', '0 accounts'],
    [1, '1 счёт', '1 account'],
    [2, '2 счёта', '2 accounts'],
    [5, '5 счетов', '5 accounts'],
    [11, '11 счетов', '11 accounts'],
    [12, '12 счетов', '12 accounts'],
    [13, '13 счетов', '13 accounts'],
    [14, '14 счетов', '14 accounts'],
    [21, '21 счёт', '21 accounts'],
    [22, '22 счёта', '22 accounts'],
    [101, '101 счёт', '101 accounts'],
    [111, '111 счетов', '111 accounts'],
  ])('renders the account count for %i', (n, ru, en) => {
    expect(i18n.global.t('accounts.count', { n }, { plural: n, locale: 'ru' })).toBe(ru);
    expect(i18n.global.t('accounts.count', { n }, { plural: n, locale: 'en' })).toBe(en);
  });
});

it('renders the separate zero messages for payday and balance freshness', () => {
  expect(i18n.global.t('dashboard.payday.today', {}, { locale: 'ru' })).toBe('Сегодня зарплата');
  expect(i18n.global.t('dashboard.payday.today', {}, { locale: 'en' })).toBe('Payday today');
  expect(i18n.global.t('close.balances.today', {}, { locale: 'ru' })).toBe('Обновлён сегодня');
  expect(i18n.global.t('close.balances.today', {}, { locale: 'en' })).toBe('Updated today');
});

it.each([2, 5, 11, 12, 13, 14, 21, 22, 101, 111])(
  'refers to all %i parked writes in the sign-in and sign-out hints',
  (n) => {
    const translate = (key: string, locale: 'ru' | 'en') => i18n.global.t(key, n, { locale });

    expect
      .soft(translate('auth.signIn.parkedHint', 'ru'))
      .toBe('Войдите в тот же аккаунт, и мы их отправим.');
    expect
      .soft(translate('auth.signIn.parkedHint', 'en'))
      .toBe('Sign in to the same account and we’ll send them.');
    expect
      .soft(translate('settings.signOutConfirm.body', 'ru'))
      .toContain('После выхода их не вернуть.');
    expect
      .soft(translate('settings.signOutConfirm.body', 'en'))
      .toContain('Once you sign out, they’re gone.');
  },
);

it('refers to one parked write in the singular', () => {
  expect(i18n.global.t('auth.signIn.parkedHint', 1, { locale: 'ru' })).toBe(
    'Войдите в тот же аккаунт, и мы её отправим.',
  );
  expect(i18n.global.t('settings.signOutConfirm.body', 1, { locale: 'ru' })).toContain(
    'После выхода её не вернуть.',
  );
});
