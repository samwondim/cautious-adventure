import { clientIp } from '@/server/auth/http';
import { beginAttempt, releaseAttempts } from '@/server/auth/lockout';
import { getAppContext } from '@/server/context';
import { SCAN_KEY_IP_LIMIT, TABLE_COOKIE, TABLE_SESSION_SECONDS, cleanTableLabel, scanKeyMatches, signTableCookie } from '@/server/domain/table-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const redirect = (to: string, headers: Record<string, string> = {}): Response =>
  new Response(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store', ...headers } });

/**
 * A table QR code opens here: `/t?key=<scan_key>&table=<label>`. A matching key sets the signed, HttpOnly
 * `origin_table` cookie (the table label and a 4 hour expiry) and goes to the menu. Anything else goes to `/scan`
 * with a reason. Cookie is `Lax`, not `Strict`: the guest arrives from a camera app, which is another site.
 */
export async function GET(req: Request): Promise<Response> {
  const app = await getAppContext();
  const url = new URL(req.url);
  const table = cleanTableLabel(url.searchParams.get('table'));
  const key = url.searchParams.get('key');
  if (table === null) return redirect('/scan?problem=table');
  if (key === null) return redirect('/scan?problem=key');

  // A wrong key counts against the address (when known); a right one does not.
  const ip = clientIp(app, req);
  const gate = ip ? await beginAttempt(app.db, [{ key: `scan:${ip}`, limit: SCAN_KEY_IP_LIMIT }], app.now()) : null;
  if (gate?.locked) return redirect('/scan?problem=wait');

  if (!await scanKeyMatches(app.db, key)) return redirect('/scan?problem=key');
  if (gate && !gate.locked) await releaseAttempts(app.db, gate.attemptIds);

  const value = await signTableCookie(app.db, table, app.now());
  if (value === null) return redirect('/scan?problem=key');
  const cookie = `${TABLE_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TABLE_SESSION_SECONDS}${app.config.secureCookies ? '; Secure' : ''}`;
  return redirect('/menu', { 'Set-Cookie': cookie });
}
