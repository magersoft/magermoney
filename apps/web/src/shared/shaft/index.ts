/**
 * The one picture of money the app draws (docs/design/direction.md, «Вал»).
 * Three.js lives behind `./engine` and is only ever fetched, never imported.
 */
export { default as ShaftStage } from './ShaftStage.vue';
export { default as ShaftCaptions } from './ShaftCaptions.vue';
export { default as CauseMark } from './CauseMark.vue';
export { prepareEngine } from './loan';
export { stageBox } from './layout';
export type { ChangeBody, ShaftBody, ShareDisc, SlotDisc, ShaftTint } from './layout';
export { MARKET, STEEL, savedTint, sinceCloseBody } from './since-close-body';
