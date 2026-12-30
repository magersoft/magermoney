import { defineAsyncComponent } from 'vue';

// Re-export this wrapper from the barrel: defining it there pulls every rate
// control and the popover engine into the startup bundle.
export const DisplayCurrencyMenu = defineAsyncComponent(() => import('./DisplayCurrencyMenu.vue'));
