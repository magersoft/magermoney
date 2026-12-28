import { describe, expect, it } from 'vitest';
import {
  CarIcon,
  HouseIcon,
  LandmarkIcon,
  LightbulbIcon,
  MonitorPlayIcon,
  ShieldCheckIcon,
  WifiIcon,
} from '@lucide/vue';
import { wholePercents } from '../src/shared/money/shares.js';
import { chargeIcon } from '../src/modules/dashboard/ui/charge-icon.js';

describe('shares in whole per cent', () => {
  it.each([
    [
      [1 / 3, 1 / 3, 1 / 3],
      [34, 33, 33],
    ],
    [
      [0.745, 0.155, 0.1],
      [75, 15, 10],
    ],
    [[1], [100]],
    [
      [0.5, 0.5, 0],
      [50, 50, 0],
    ],
    [
      [0, 0],
      [0, 0],
    ],
    [[], []],
  ])('%j are %j', (shares, whole) => expect(wholePercents(shares)).toEqual(whole));

  it('leaves a share under one per cent its place', () => {
    expect(wholePercents([0.996, 0.004])).toEqual([99, 'under']);
    expect(wholePercents([0.6, 0.392, 0.008])).toEqual([60, 39, 'under']);
  });

  it('adds up to a hundred for any parts', () => {
    let seed = 7;
    const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 2000; n++) {
      const raw = Array.from({ length: 1 + Math.floor(next() * 8) }, () => next() ** 6);
      const sum = raw.reduce((a, b) => a + b, 0);
      const shares = raw.map((x) => x / sum);
      const said = wholePercents(shares);
      const whole = said.reduce<number>((a, b) => a + (b === 'under' ? 0 : b), 0);
      const small = shares.filter((s) => s < 0.01).reduce((a, b) => a + b, 0) * 100;
      expect(whole).toBe(small ? 100 - Math.max(1, Math.round(small)) : 100);
      said.forEach((p, i) => {
        if (p !== 'under') expect(Math.abs(p - shares[i]! * 100)).toBeLessThanOrEqual(1);
        if (p !== 'under') expect(p).toBeGreaterThan(0);
      });
    }
  });
});

describe('the picture of a charge', () => {
  it.each([
    ['Жильё', HouseIcon],
    ['Аренда квартиры', HouseIcon],
    ['Дом', HouseIcon],
    ['Rent', HouseIcon],
    ['Коммуналка', LightbulbIcon],
    ['Связь и интернет', WifiIcon],
    ['Подписки', MonitorPlayIcon],
    ['Страховка машины', ShieldCheckIcon],
    ['Car insurance', ShieldCheckIcon],
    ['Ипотека', LandmarkIcon],
    ['Car', CarIcon],
  ])('knows %s', (name, icon) => expect(chargeIcon(name)).toBe(icon));

  it('takes the category first, and the name of the charge where that says nothing', () => {
    expect(chargeIcon('Подписки', 'Аренда')).toBe(MonitorPlayIcon);
    expect(chargeIcon('Разное', 'Аренда')).toBe(HouseIcon);
  });

  it('does not find a word inside another', () => {
    for (const name of ['Газета', 'Домофон', 'Card', 'Unrented', 'Прочее', undefined])
      expect(chargeIcon(name), name).toBeNull();
  });
});
