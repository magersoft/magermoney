/**
 * What a person calls the check their device makes. WebAuthn does not say which
 * it will be, so the platform's own word stands where there is one, and
 * elsewhere the screen speaks of the device in general.
 */
export const DEVICE_WAYS = ['face', 'touch', 'hello', 'other'] as const;
export type DeviceWay = (typeof DEVICE_WAYS)[number];

export function deviceWay({
  userAgent,
  maxTouchPoints,
}: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator): DeviceWay {
  // An iPad says it is a Mac. No Mac has a touch screen.
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'face';
  if (/Macintosh/.test(userAgent)) return maxTouchPoints > 1 ? 'face' : 'touch';
  return /Windows/.test(userAgent) ? 'hello' : 'other';
}
