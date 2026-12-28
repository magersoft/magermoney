import type { Component } from 'vue';

/** One kind of record in the sheet of the "+". */
export interface KindOption {
  value: string;
  /** One short word: four of them stand in a row on the smallest phone. */
  label: string;
  /** The whole name where the word is short for it: «Регулярный расход». What a screen reader says. */
  name?: string;
  icon?: Component;
  /** Money that comes in or goes out: the icon of the chosen kind takes the colour its amounts have. */
  tone?: 'in' | 'out';
}
