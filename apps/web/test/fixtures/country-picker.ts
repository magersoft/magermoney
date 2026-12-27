import { flushPromises, type DOMWrapper, type VueWrapper } from '@vue/test-utils';

/** Opens the country row, types, and takes the country by its code. */
export async function pickCountry(
  within: Pick<VueWrapper | DOMWrapper<Element>, 'get'>,
  query: string,
  code: string,
) {
  await within.get('[data-testid="country-trigger"]').trigger('click');
  await flushPromises();
  const search = document.querySelector<HTMLInputElement>('[data-slot="combobox-input"]')!;
  search.value = query;
  search.dispatchEvent(new Event('input'));
  await flushPromises();
  document.querySelector<HTMLElement>(`[data-testid="country-option-${code}"]`)!.click();
  await flushPromises();
}
