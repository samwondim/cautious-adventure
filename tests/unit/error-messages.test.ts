import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { failure } from '../../src/lib/action-result';
import { ERROR_MESSAGES, errorMessage, failureMessage } from '../../src/lib/error-messages';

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


describe('plain messages for the staff pages and the cashier and kitchen screens', () => {
  it('finds the codes it checks', () => {
    expect(serverCodes()).toEqual(expect.arrayContaining(['cannot_edit_self', 'name_in_use', 'invalid_login']));
  });

  it('has a message for every error code the server can send', () => {
    const missing = serverCodes().filter((c) => !(c in ERROR_MESSAGES));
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

describe('failureMessage', () => {
  it('names the table and the waitress for table_in_use, as the legacy cashier page did', () => {
    expect(failureMessage({ error: 'table_in_use', table_no: '12', waiter_name: 'Netsi' })).toBe(
      'Table 12 still has an open order (waitress: Netsi). Add the new items to that order with its Add item button, or finish its payment first.',
    );
    expect(failureMessage({ error: 'table_in_use' })).toContain('still has an open order');
  });

  it('names the HTTP status for an answer that was not JSON, and never shows an unknown code', () => {
    expect(failureMessage({ error: 'bad_response', status: 502 })).toContain('status 502');
    expect(failureMessage({ error: 'zzz_unknown' })).toBe(ERROR_MESSAGES.server_error);
    expect(failureMessage({ error: 'network_error' })).toBe(ERROR_MESSAGES.network_error);
  });
});
