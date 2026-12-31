import { inject, shallowRef, triggerRef, watch, toRaw, type InjectionKey } from 'vue';

/** This tab's cache on the device, as a screen may ask about it. */
export interface DeviceSave {
  /** Whether the last save was taken. Reactive. */
  succeeded(): boolean;
  /** Saves now what this tab holds. */
  save(): Promise<void>;
}

/** Provided by the composition root. Absent (in a test), every save is taken as done. */
export const DEVICE_SAVE_KEY: InjectionKey<DeviceSave> = Symbol('mm:device-save');

export const useDeviceSave = (): DeviceSave | null => inject(DEVICE_SAVE_KEY, null);

/** One installed app, one serialized persister. A retry only flushes it. */
let device: { save: () => Promise<void>; has: (variables: unknown) => boolean } | undefined;
export const deviceWarning = shallowRef(false);
export const retryingDevice = shallowRef(false);
const waiting = new Map<unknown, () => void>();
let warning: ReturnType<typeof setTimeout> | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let delay = 2000;
let flushing = false;

export function bindDeviceWrites(save: () => Promise<void>, has: (variables: unknown) => boolean) {
  device = { save, has };
  const back = () => {
    if (!document.hidden) retryDeviceWrites();
  };
  document.addEventListener('visibilitychange', back);
  return () => {
    document.removeEventListener('visibilitychange', back);
    device = undefined;
    flushing = false;
    for (const stop of waiting.values()) stop();
  };
}

export function retryDeviceWrites() {
  if (!device || !waiting.size) return;
  if (flushing) {
    retryingDevice.value = deviceWarning.value;
    return;
  }
  const local = device;
  clearTimeout(retry);
  flushing = true;
  retryingDevice.value = deviceWarning.value;
  // A slow transaction may still commit. The warning allows leaving the
  // sheet, but only settlement frees this writer for another attempt.
  const finished = (failed: boolean) => {
    if (device !== local) return;
    flushing = false;
    retryingDevice.value = false;
    if (!waiting.size) return;
    if (failed) deviceWarning.value = true;
    // A successful flush may have carried only an earlier snapshot.
    retry = setTimeout(retryDeviceWrites, delay);
    delay = Math.min(delay * 2, 30000);
  };
  void local.save().then(
    () => finished(false),
    () => finished(true),
  );
}

/** Dehydration keeps the variables object. Confirm this exact write only
 * after the transaction carrying it has completed, never on a successful put. */
export function confirmOnDevice(variables: unknown, kept: () => void) {
  const local = device;
  const key = toRaw(variables);
  if (!local || local.has(key)) {
    kept();
    return;
  }
  const unwatch = watch(
    () => local.has(key),
    (yes) => {
      if (!yes) return;
      stop();
      kept();
    },
    { flush: 'sync' },
  );
  function stop() {
    unwatch();
    waiting.delete(key);
    if (!waiting.size) {
      clearTimeout(warning);
      clearTimeout(retry);
      delay = 2000;
      retryingDevice.value = false;
      deviceWarning.value = false;
    }
  }
  waiting.set(key, stop);
  // Back dismissed the dialog for a previous write. A new sheet hides
  // its retry banner, so ask again even if the warning is already on.
  if (deviceWarning.value) triggerRef(deviceWarning);
  else if (waiting.size === 1) {
    warning = setTimeout(() => (deviceWarning.value = true), 3000);
    retryDeviceWrites();
  }
  return stop;
}

export function noLongerWaiting(variables: unknown) {
  waiting.get(toRaw(variables))?.();
}
