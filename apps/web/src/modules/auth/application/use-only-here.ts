import { computed, onMounted, onScopeDispose, watch, type Ref } from 'vue';
import { useDeviceSave } from '@/shared/api/device-save';

/**
 * Whether the writes that wait for a sign-in are in this tab's memory alone.
 * The device refuses to store them while it holds the next person's cache and
 * that person's session has ended too (ADR 0016). Closing the tab loses them,
 * so the browser asks first for as long as that is so.
 *
 * Asks the device as the screen opens and each time it is looked at again: a
 * tab that slept through the change has not tried to save since.
 */
export function useOnlyHere(parked: Readonly<Ref<number>>): Readonly<Ref<boolean>> {
  const device = useDeviceSave();
  const onlyHere = computed(() => parked.value > 0 && device?.succeeded() === false);
  const check = () => {
    if (parked.value > 0 && document.visibilityState === 'visible')
      void device?.save().catch(() => undefined);
  };
  const ask = (event: Event) => event.preventDefault();

  onMounted(check);
  watch(parked, check);
  document.addEventListener('visibilitychange', check);
  watch(
    onlyHere,
    (now) => {
      if (now) window.addEventListener('beforeunload', ask);
      else window.removeEventListener('beforeunload', ask);
    },
    { immediate: true },
  );
  onScopeDispose(() => {
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('beforeunload', ask);
  });
  return onlyHere;
}
