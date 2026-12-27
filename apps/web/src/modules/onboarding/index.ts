import { routeComponent } from '@/shared/layout/route-fallback';

/**
 * Public API of the onboarding module: the first run. It owns no data, only
 * who is offered it and the order of the steps; what a step saves is saved by
 * the module it belongs to.
 */
export { provideFirstRun } from './application/first-run';
export const FirstRunPage = routeComponent(() => import('./ui/FirstRunPage.vue'));
