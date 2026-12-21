import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { failure } from '../../src/lib/action-result';
import { ERROR_MESSAGES, errorMessage } from '../../src/lib/error-messages';

/** Every error code written in src/server and in the phase 6 actions. */
function serverCodes(): string[] {
  const codes = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry.name)) {
        const src = readFileSync(full, 'utf8');
        for (const m of src.matchAll(/(?:DomainError|jsonError|failure)\('([a-z_]+)'|error: '([a-z_]+)'/g)) codes.add((m[1] ?? m[2])!);
      }
    }
  };
  for (const dir of ['src/server', 'app']) walk(path.join(process.cwd(), dir));
  return [...codes].sort();
}

/** Codes only the legacy cashier and kitchen screens can receive: their messages are in public/cashier.js. */
const CASHIER_SCREEN_ONLY = [
  'bad_image_type', 'empty_cart', 'image_required', 'image_too_large', 'invalid_amount', 'invalid_item', 'invalid_payment_method',
  'invalid_quantity', 'list_too_long', 'missing_fields', 'not_a_kitchen_item', 'payment_mismatch', 'receipt_not_needed',
  'receipt_photo_missing', 'receipt_required', 'table_in_use', 'table_required', 'tip_waiter_required', 'upload_dir_unwritable',
  'upload_failed', 'waiter_invalid', 'waiter_required', 'waitress_cannot_complete', 'waitress_cannot_order',
];

describe('plain messages for the phase 6 pages', () => {
  it('finds the codes it checks', () => {
    expect(serverCodes()).toEqual(expect.arrayContaining(['cannot_edit_self', 'name_in_use', 'invalid_login']));
  });

  it('has a message for every server error code the staff pages or the public menu can show', () => {
    const missing = serverCodes().filter((c) => !CASHIER_SCREEN_ONLY.includes(c) && !(c in ERROR_MESSAGES));
    expect(missing).toEqual([]);
  });

  it('never shows a raw code or "An error occurred"', () => {
    for (const [code, message] of Object.entries(ERROR_MESSAGES)) {
      expect(message, code).not.toMatch(/error occurred/i);
      expect(message, code).not.toContain(code);
      expect(message.length, code).toBeGreaterThan(10);
    }
    expect(errorMessage('something_unheard_of')).toBe(ERROR_MESSAGES.server_error);
    expect(errorMessage(undefined)).toBe(ERROR_MESSAGES.server_error);
  });

  it('names the wait in a lockout message', () => {
    expect(failure('too_many_attempts', { retryAfterSeconds: 600 }).message).toBe('Too many wrong attempts. Try again in 10 minutes.');
    expect(failure('too_many_attempts', { retryAfterSeconds: 30 }).message).toBe('Too many wrong attempts. Try again in 1 minute.');
  });
});
