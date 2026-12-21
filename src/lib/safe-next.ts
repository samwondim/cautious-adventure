import type { StaffRole } from '../db/schema';

/** Where each role lands after signing in, and from `/`. The cashier and kitchen screens are still the legacy pages. */
export function roleHome(role: StaffRole): string {
  switch (role) {
    case 'admin':
      return '/admin';
    case 'kitchen':
      return '/kds.html';
    default:
      return '/cashier.html';
  }
}

/**
 * A `next` value is only followed when it is a path on this site: it starts with one slash, has no backslash or
 * control character (browsers treat `/\\host` as `//host`), and does not point back at the login page.
 */
export function safeNext(value: string | null | undefined): string | null {
  if (!value || value.length > 300) return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  if (value === '/login' || value.startsWith('/login?') || value.startsWith('/login/')) return null;
  return value;
}
