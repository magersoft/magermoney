import type { Component } from 'vue';
import {
  BabyIcon,
  CarIcon,
  DumbbellIcon,
  GraduationCapIcon,
  HeartPulseIcon,
  HouseIcon,
  LandmarkIcon,
  LightbulbIcon,
  MonitorPlayIcon,
  PawPrintIcon,
  PercentIcon,
  PlaneIcon,
  ShieldCheckIcon,
  ShoppingCartIcon,
  WifiIcon,
} from '@lucide/vue';

/*
 * A category has no picture of its own in the data, so the common ones are told
 * by the beginning of a word of their name, in both languages of the app. The
 * first that fits wins: «страховка машины» is insurance.
 */
const PICTURES: [Component, string][] = [
  [ShieldCheckIcon, 'страхов|insur|осаго|каско'],
  [LandmarkIcon, 'ипотек|кредит|рассроч|долг|mortgage|loan|credit|debt'],
  [PercentIcon, 'налог|tax'],
  [LightbulbIcon, 'коммунал|жкх|электр|свет$|газ$|вода$|отоплен|utilit|electric|water|heating'],
  [HouseIcon, 'жиль|жилищ|аренд|квартир|дом$|rent$|home|hous|apartment'],
  [WifiIcon, 'связь|интернет|телефон|мобильн|internet|phone|mobile|wi'],
  [MonitorPlayIcon, 'подписк|кино|музык|сервис|subscri|stream|music|netflix|spotify|youtube'],
  [DumbbellIcon, 'спорт|фитнес|спортзал|зал$|бассейн|йог|gym|fitness|sport|yoga'],
  [HeartPulseIcon, 'здоров|врач|медицин|лекарств|аптек|стоматолог|health|medic|doctor|dent|pharm'],
  [CarIcon, 'транспорт|авто|машин|бензин|парков|проездн|transport|car$|fuel|parking|transit'],
  [GraduationCapIcon, 'образован|учёб|учеб|курсы|школ|универ|educat|school|course|tuition|univers'],
  [BabyIcon, 'дети|детск|ребён|ребен|садик|kid|child|baby|daycare'],
  [PawPrintIcon, 'питом|кошк|собак|ветеринар|pet$|pets$|cat$|dog$|vet$'],
  [PlaneIcon, 'путешеств|отпуск|поездк|travel|vacation|trip'],
  [ShoppingCartIcon, 'продукт|еда$|питан|супермаркет|grocer|food'],
];
const pictures = PICTURES.map(
  ([icon, stems]) =>
    [icon, new RegExp(`(?:^|[^\\p{L}])(?:${stems.replaceAll('$', '(?!\\p{L})')})`, 'iu')] as const,
);

/** The picture of a charge by its category, then by its own name; null where neither is a common one. */
export function chargeIcon(...names: (string | undefined)[]): Component | null {
  for (const name of names)
    for (const [icon, words] of pictures) if (name && words.test(name)) return icon;
  return null;
}
