import { describe, expect, it, vi } from 'vitest';
import { createSSRApp, defineComponent, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createI18n } from 'vue-i18n';
import { COUNTRY_CODES } from '@magermoney/ui';
import en from '../src/locales/country.en.json';
import ru from '../src/locales/country.ru.json';
import { countryOptions } from '../src/shared/countries/options';

describe('countryOptions', () => {
  it('names every country the picker can offer, in both languages', () => {
    const unnamed = COUNTRY_CODES.filter(
      (code) =>
        !(code in (ru.country as Record<string, string>)) ||
        !(code in (en.country as Record<string, string>)),
    );
    expect(unnamed).toEqual([]);
  });

  /*
   * A plain sort would put «Ямайка» before «Япония» by code point and leave
   * "Åland" at the end of the English list; the locale's own collation is the
   * only thing that reads as alphabetical to the person scrolling.
   */
  it('orders the list by the alphabet of the language it is in', () => {
    const names = (locale: 'ru' | 'en', messages: { country: Record<string, string> }) =>
      countryOptions(COUNTRY_CODES, (code) => messages.country[code] ?? code, locale).map(
        (o) => o.name,
      );

    const russian = names('ru', ru as unknown as { country: Record<string, string> });
    expect(russian).toEqual([...russian].sort(new Intl.Collator('ru').compare));

    const english = names('en', en as unknown as { country: Record<string, string> });
    expect(english.indexOf('Åland Islands')).toBeLessThan(english.indexOf('Belgium'));
  });

  it('keeps the alpha-2 code beside the name, which is what the API stores', () => {
    const names = ru.country as Record<string, string>;
    const options = countryOptions(['PT', 'RU'], (code) => names[code] ?? code, 'ru');
    expect(options).toContainEqual({ code: 'PT', name: 'Португалия' });
  });
});

it('fails before falling back when the picker looks up a country missing from RU', async () => {
  vi.resetModules();
  vi.doMock('../src/locales/country.ru.json', () => {
    const { country } = structuredClone(ru) as { country: Record<string, string> };
    delete country.PT;
    return { default: { country } };
  });
  const { useCountryOptions } = await import('../src/shared/countries/options');
  vi.doUnmock('../src/locales/country.ru.json');
  const i18n = createI18n({
    legacy: false,
    locale: 'ru',
    fallbackLocale: 'en',
    messages: { ru: {}, en: {} },
  });
  const app = createSSRApp(
    defineComponent({
      setup() {
        const options = useCountryOptions();
        return () =>
          h(
            'ul',
            options.value.map(({ name }) => h('li', name)),
          );
      },
    }),
  );
  app.use(i18n);
  await expect(renderToString(app)).rejects.toThrow('Missing translation ru:country.PT');
});
