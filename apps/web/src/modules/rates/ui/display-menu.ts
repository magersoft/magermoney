import { defineAsyncComponent, h } from 'vue';

// Re-export this wrapper from the barrel: defining it there pulls every rate
// control and the popover engine into the startup bundle.
const titleOnly = ({ title, testid }: { title: string; testid: string }) =>
  h('span', { 'data-testid': testid }, title);
export const DisplayCurrencyMenu = defineAsyncComponent({
  loader: () => import('./DisplayCurrencyMenu.vue'),
  delay: 0,
  loadingComponent: titleOnly,
  errorComponent: titleOnly,
});
