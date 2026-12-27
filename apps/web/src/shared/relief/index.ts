/**
 * The one picture of money the app draws (docs/design/direction.md, «Рельеф»).
 * Three.js lives behind `./engine` and is only ever fetched, never imported.
 */
export { default as ReliefStage } from './ReliefStage.vue';
export { default as ReasonBars } from './ReasonBars.vue';
export { default as MonthSteps } from './MonthSteps.vue';
export { prepareEngine } from './loan';
export { REST, niceLimit, reasonLimit, reasonReach, reliefScale, scaleEnd } from './layout';
export { scaleLabel } from './scale-label';
export type { ReliefBody, ReliefLayer, ReliefMonth, ReliefTint } from './layout';
