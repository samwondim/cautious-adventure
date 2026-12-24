/**
 * The table QR gate (PORT_PLAN.md 18.2 and 18.7).
 *
 * Every printed table QR links to `/t?key=<scan_key>&table=<label>`. The server compares the key with the `scan_key`
 * setting in constant time and, when it matches, hands the guest a signed `origin_table` cookie: the table label and
 * an expiry, with an HMAC keyed from `scan_key`. The label therefore cannot be forged without the key, and rotating
 * the key makes every cookie handed out before it invalid at once.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Executor } from './tx';
import { getSetting, setSetting } from './settings';

export const TABLE_COOKIE = 'origin_table';
export const TABLE_SESSION_SECONDS = 4 * 60 * 60;
export const TABLE_LABEL_MAX = 30;
export const SCAN_KEY_SETTING = 'scan_key';
/** Wrong keys one address may try in the lockout window (15 minutes) before it is turned away. */
export const SCAN_KEY_IP_LIMIT = 20;

/** A label that is safe to print, put in a URL and show on the cashier screen: 1 to 30 letters, digits, spaces and `. _ # -`. */
export function cleanTableLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const label = raw.trim().replace(/\s+/g, ' ');
  if (label.length === 0 || label.length > TABLE_LABEL_MAX) return null;
  return /^[\p{L}\p{N} ._#-]+$/u.test(label) ? label : null;
}

export async function getScanKey(db: Executor): Promise<string | null> {
  const key = (await getSetting(db, SCAN_KEY_SETTING))?.trim();
  return key ? key : null;
}

/** Make a new scan key (also the first one, when none is set). Every old QR code and table cookie stops working. */
export async function rotateScanKey(db: Executor): Promise<void> {
  await setSetting(db, SCAN_KEY_SETTING, randomBytes(18).toString('base64url'));
}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Constant-time comparison of the key in a QR link with the stored one. False when no key is set. */
export async function scanKeyMatches(db: Executor, candidate: unknown): Promise<boolean> {
  const key = await getScanKey(db);
  if (key === null || typeof candidate !== 'string') return false;
  return timingSafeEqual(digest(candidate), digest(key));
}

const sign = (key: string, payload: string): string => createHmac('sha256', key).update(`origin-table-v1:${payload}`).digest('base64url');

/** The cookie value for a table, valid for 4 hours from `now`. Null when no scan key is set. */
export async function signTableCookie(db: Executor, table: string, now: Date): Promise<string | null> {
  const key = await getScanKey(db);
  if (key === null) return null;
  const payload = Buffer.from(JSON.stringify({ t: table, e: Math.floor(now.getTime() / 1000) + TABLE_SESSION_SECONDS }), 'utf8').toString('base64url');
  return `${payload}.${sign(key, payload)}`;
}

/** The table a cookie names, or null when it is missing, forged, expired, or signed with an older key. */
export async function readTableCookie(db: Executor, value: string | null | undefined, now: Date): Promise<{ table: string; expiresAt: Date } | null> {
  const key = await getScanKey(db);
  if (key === null || typeof value !== 'string' || value.length > 400) return null;
  const dot = value.indexOf('.');
  if (dot < 1) return null;
  const payload = value.slice(0, dot);
  const given = Buffer.from(value.slice(dot + 1), 'base64url');
  const expected = Buffer.from(sign(key, payload), 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { t?: unknown; e?: unknown };
    const table = cleanTableLabel(parsed.t);
    if (table === null || typeof parsed.e !== 'number' || !Number.isFinite(parsed.e)) return null;
    if (parsed.e * 1000 <= now.getTime()) return null;
    return { table, expiresAt: new Date(parsed.e * 1000) };
  } catch {
    return null;
  }
}
