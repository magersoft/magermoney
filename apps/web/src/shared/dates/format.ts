import { todayIso } from './today';

export type DateLocale = 'ru' | 'en';
const intl = (l: DateLocale) => (l === 'ru' ? 'ru-RU' : 'en-US');
/**
 * IsoDate denotes a calendar day. Parse and display it in UTC so it never
 * crosses midnight. An instant belongs to the reader's local calendar.
 */
export function formatDate(iso: string, locale: DateLocale): string {
  const calendar = iso.length === 10;
  const date = new Date(iso);
  const year = calendar ? date.getUTCFullYear() : date.getFullYear();
  const day = new Intl.DateTimeFormat(intl(locale), {
    day: 'numeric',
    month: locale === 'ru' ? 'long' : 'short',
    timeZone: calendar ? 'UTC' : undefined,
  }).format(date);
  if (String(year) === todayIso().slice(0, 4)) return day;
  return locale === 'ru' ? `${day} ${year}` : `${day}, ${year}`;
}

export const formatDay = formatDate;
export const formatDayAndMonth = formatDay;

export const formatDateTime = (iso: string, locale: DateLocale): string =>
  `${formatDate(iso, locale)}, ${formatTime(iso, locale)}`;

/**
 * The name of the month a calendar date falls in: «Сентябрь 2026». Russian
 * gives it lower case, which is right inside a sentence and wrong as the
 * heading of a period, so the first letter is raised.
 */
export const formatMonth = (isoDate: string, locale: DateLocale): string => {
  return `${formatMonthNameStart(isoDate, locale)} ${isoDate.slice(0, 4)}`;
};

/**
 * The month's name alone, as it stands inside a sentence: «ноябрь» in
 * «Закрыть ноябрь», "November" in "Close November". Russian lower case,
 * English capitalised, as each language writes it.
 */
export const formatMonthName = (isoDate: string, locale: DateLocale): string =>
  new Intl.DateTimeFormat(intl(locale), { month: 'long', timeZone: 'UTC' }).format(
    new Date(isoDate),
  );

/** The same name at the start of a sentence: «Ноябрь уже закрыт». */
export const formatMonthNameStart = (isoDate: string, locale: DateLocale): string => {
  const name = formatMonthName(isoDate, locale);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
};

/*
 * Intl names a month in two Russian cases, «ноябрь» and «ноября», and the one
 * «в» needs is neither. Every month's prepositional form ends in «е»: the
 * nominative drops its soft sign or «й» (ноябрь → ноябре, май → мае) or adds
 * it (март → марте, август → августе).
 */
const prepositional = (name: string) => (/[ьй]$/.test(name) ? name.slice(0, -1) : name) + 'е';

/** The month after «в» / "in": «ноябре» in «Отложено в ноябре», "November" in "Saved in November". */
export const formatMonthIn = (isoDate: string, locale: DateLocale): string => {
  const name = formatMonthName(isoDate, locale);
  return locale === 'ru' ? prepositional(name) : name;
};

/** The month a day belongs to, after «конец»: «октября» in «с конца октября», "October". */
export const formatMonthOf = (isoDate: string, locale: DateLocale): string => {
  if (locale === 'ru') return formatDay(isoDate, locale).replace(/^\d+\s/, '');
  const year = isoDate.slice(0, 4);
  const name = formatMonthName(isoDate, locale);
  return year === todayIso().slice(0, 4) ? name : `${name} ${year}`;
};

/** The month and always its year, after «около» / "around": «ноября 2028», "November 2028". */
export const formatMonthOfYear = (isoDate: string, locale: DateLocale): string => {
  const year = isoDate.slice(0, 4);
  if (locale === 'en') return `${formatMonthName(isoDate, locale)} ${year}`;
  const day = new Intl.DateTimeFormat(intl(locale), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(isoDate));
  return `${day.replace(/^\d+\s/, '')} ${year}`;
};

/** When in the day it happened: «14:32». */
export const formatTime = (iso: string, locale: DateLocale): string =>
  new Intl.DateTimeFormat(intl(locale), {
    hour: locale === 'ru' ? '2-digit' : 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));

/** `datetime-local` wants local time without the zone. */
export const toLocalInput = (iso: string): string => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fromLocalInput = (local: string): string => new Date(local).toISOString();
/**
 * The instant a field that opened on `exact` stands for. It shows minutes only,
 * so while it still shows `exact`'s minute it means `exact`, seconds and all:
 * sending the minute instead would date a write earlier than it was made, and
 * one made later in that minute would count as the newer.
 */
export const fromLocalInputKeeping = (local: string, exact: string | undefined): string =>
  exact !== undefined && toLocalInput(exact) === local ? exact : fromLocalInput(local);

/** «окт», "Oct": a month where a whole name has no room, under a picture or a day. */
export function formatMonthShort(day: string, locale: DateLocale): string {
  return new Intl.DateTimeFormat(intl(locale), { month: 'short', timeZone: 'UTC' })
    .format(new Date(`${day}T00:00:00Z`))
    .replace('.', '');
}

/**
 * «10 января», "Jan 10": a day a few weeks off at the most, whose year says
 * nothing. The number and the month stay on one line.
 */
export const formatNearDay = (day: string, locale: DateLocale): string =>
  new Intl.DateTimeFormat(intl(locale), {
    day: 'numeric',
    month: locale === 'ru' ? 'long' : 'short',
    timeZone: 'UTC',
  })
    .format(new Date(day))
    .replace(' ', '\u00a0');

/** «10 янв», "Jan 10": the same day at the end of a scale. */
export const formatNearDayShort = (day: string, locale: DateLocale): string =>
  new Intl.DateTimeFormat(intl(locale), { day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(day))
    .replace('.', '');
