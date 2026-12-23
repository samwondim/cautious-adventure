/** The receipt photo is scaled down before it is sent (PORT_PLAN.md 20.4 C43): 1280 px on the long side, JPEG at 0.65. */
export const PHOTO_MAX_SIDE = 1280;
export const PHOTO_JPEG_QUALITY = 0.65;

/** The size to draw a `width` by `height` frame at. A smaller frame is not scaled up. */
export function scaledSize(width: number, height: number, maxSide = PHOTO_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export const CAMERA_UNSUPPORTED = 'This browser cannot open the camera here. Open the system in Chrome or Safari over https, then try again.';
export const CAMERA_DENIED = 'The camera could not be opened. Allow camera access for this site (browser settings, Site permissions, Camera), then tap Take photo again.';
export const CAMERA_HINT = 'Ask the client to open the payment receipt on their phone, then fit it inside the frame.';

/** The camera request: the back camera when there is one, up to 1920 px. No audio. */
export const CAMERA_CONSTRAINTS = { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1920 } }, audio: false } as const;

/** "CBE, Telebirr or Hiyaw". */
export function listWords(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}
