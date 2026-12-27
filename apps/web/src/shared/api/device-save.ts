import { inject, type InjectionKey } from 'vue';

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
