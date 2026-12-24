/**
 * Session checks for pages and Server Actions (PORT_PLAN.md 18.2). They read the `origin_session` cookie through
 * `cookies()` and use the same `authenticateToken` as the legacy endpoints, so a session works on both.
 *
 *   const access = await getPageStaff(['admin'], '/admin/staff');
 *   if (!access.ok) return <NotAllowed role={access.staff.role} />;
 */
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { StaffRole } from '../../db/schema';
import { failure } from '../../lib/action-result';
import { pageAppContext } from '../page-context';
import { authenticateToken, SESSION_COOKIE, type SessionStaff } from './sessions';

/** The signed-in staff member, or null. Looked up once per request. */
export const getSessionStaff = cache(async (): Promise<SessionStaff | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return (await authenticateToken(await pageAppContext(), token))?.staff ?? null;
});

export type PageAccess = { ok: true; staff: SessionStaff } | { ok: false; staff: SessionStaff };

/**
 * No session sends the visitor to the login page and back to `next` afterwards. The kitchen account is sent to its own
 * screen from any page that does not list the `kitchen` role. Another role gets `ok: false`, and the page shows "not allowed" (no `forbidden()`, which needs
 * the experimental `authInterrupts` flag).
 */
export async function getPageStaff(roles: readonly StaffRole[], next: string): Promise<PageAccess> {
  const staff = await getSessionStaff();
  if (!staff) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (staff.role === 'kitchen' && !roles.includes('kitchen')) redirect('/kds');
  return { ok: roles.includes(staff.role), staff };
}

export type ActionAccess = { ok: true; staff: SessionStaff } | { ok: false; result: ReturnType<typeof failure> };

/**
 * The guard at the top of every Server Action: a Server Action is a public POST endpoint, so it re-checks the
 * session and the role itself and never trusts that the page was only shown to the right people.
 */
export async function getActionStaff(roles: readonly StaffRole[]): Promise<ActionAccess> {
  const staff = await getSessionStaff();
  if (!staff) return { ok: false, result: failure('not_authenticated') };
  if (staff.role === 'kitchen' || !roles.includes(staff.role)) return { ok: false, result: failure('not_allowed') };
  return { ok: true, staff };
}
