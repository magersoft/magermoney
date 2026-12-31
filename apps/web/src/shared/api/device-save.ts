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
let timer: ReturnType<typeof setTimeout> | undefined;
let attempt = 0;

export function bindDeviceWrites(save: () => Promise<void>, has: (variables: unknown) => boolean) {
  device = { save, has };
  return () => {
    device = undefined;
    for (const stop of waiting.values()) stop();
  };
}

export function retryDeviceWrites() {
  if (!device || !waiting.size || retryingDevice.value) return;
  const mine = ++attempt;
  clearTimeout(timer);
  retryingDevice.value = deviceWarning.value;
  const warn = () => {
    if (attempt !== mine || !waiting.size) return;
    retryingDevice.value = false;
    deviceWarning.value = true;
  };
  timer = setTimeout(warn, 3000);
  void device.save().catch(warn);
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
      clearTimeout(timer);
      retryingDevice.value = false;
      deviceWarning.value = false;
    }
  }
  waiting.set(key, stop);
  // Back dismissed the dialog for a previous write. A new sheet hides
  // its retry banner, so ask again even if the warning is already on.
  if (deviceWarning.value) triggerRef(deviceWarning);
  else if (waiting.size === 1) retryDeviceWrites();
  return stop;
}

export function noLongerWaiting(variables: unknown) {
  waiting.get(toRaw(variables))?.();
}
