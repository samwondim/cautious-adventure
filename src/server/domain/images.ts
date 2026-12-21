/** Image upload helpers shared by receipt photos and menu photos: type by magic bytes, size cap, safe write. */
import { randomBytes } from 'node:crypto';
import { access, constants, mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DomainError } from './errors';

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export type ImageExt = 'jpg' | 'png' | 'webp' | 'gif';

export const IMAGE_CONTENT_TYPES: Record<ImageExt, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

/** The image type of a file, read from its first bytes. The client's file name and MIME type are never trusted. */
export function sniffImage(bytes: Uint8Array): ImageExt | null {
  const at = (i: number, ...v: number[]) => v.every((b, k) => bytes[i + k] === b);
  if (bytes.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return 'jpg';
  if (bytes.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (bytes.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'webp'; // RIFF....WEBP
  if (bytes.length >= 6 && at(0, 0x47, 0x49, 0x46, 0x38) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return 'gif'; // GIF87a / GIF89a
  return null;
}

export interface ImageUpload {
  bytes: Buffer;
  ext: ImageExt;
}

/**
 * Read one uploaded form part. Returns null when no file was sent (a missing
 * part or an empty file); throws `image_too_large` or `bad_image_type`.
 */
export async function readImageUpload(part: FormDataEntryValue | null, allowed: readonly ImageExt[]): Promise<ImageUpload | null> {
  if (!part || typeof part === 'string' || typeof part.arrayBuffer !== 'function' || part.size === 0) return null;
  if (part.size > MAX_IMAGE_BYTES) throw new DomainError('image_too_large');
  const bytes = Buffer.from(await part.arrayBuffer());
  const ext = sniffImage(bytes);
  if (!ext || !allowed.includes(ext)) throw new DomainError('bad_image_type');
  return { bytes, ext };
}

/** A stored name is a plain file name: letters, digits, `_` and `-`, one extension. Anything else is never opened or deleted. */
export const SAFE_FILE_NAME = /^[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/;

export const randomHex = (bytes: number): string => randomBytes(bytes).toString('hex');

/** Write to a temporary name in the target folder, then rename into place, so a half-written file never has the final name. */
export async function storeFile(dir: string, fileName: string, bytes: Buffer): Promise<void> {
  try {
    await mkdir(dir, { recursive: true });
    await access(dir, constants.W_OK);
  } catch {
    throw new DomainError('upload_dir_unwritable');
  }
  const temp = path.join(dir, `.${fileName}.${randomHex(4)}.tmp`);
  try {
    await writeFile(temp, bytes, { flag: 'wx' });
    await rename(temp, path.join(dir, fileName));
  } catch {
    await unlink(temp).catch(() => undefined);
    throw new DomainError('upload_failed');
  }
}

/** Best-effort delete of a stored file by name. */
export async function removeStoredFile(dir: string, fileName: string | null | undefined): Promise<void> {
  if (!fileName || !SAFE_FILE_NAME.test(fileName)) return;
  await unlink(path.join(dir, fileName)).catch(() => undefined);
}
