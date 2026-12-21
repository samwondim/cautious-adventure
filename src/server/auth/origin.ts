import type { AppContext } from '../context';

/**
 * The public address of this site, for the links in the QR codes. `APP_ORIGIN` (the first entry) wins when it is set;
 * otherwise the address the admin is using right now (behind a proxy, the forwarded host).
 */
export function publicOrigin(app: AppContext, headers: Headers): string {
  const configured = app.config.allowedOrigins[0];
  if (configured) return configured.replace(/\/+$/, '');
  const forwardedHost = app.config.trustProxy ? headers.get('x-forwarded-host')?.split(',')[0]?.trim() : null;
  const host = forwardedHost || headers.get('host') || 'localhost:3000';
  const forwardedProto = app.config.trustProxy ? headers.get('x-forwarded-proto')?.split(',')[0]?.trim() : null;
  const proto = forwardedProto === 'http' || forwardedProto === 'https' ? forwardedProto : app.config.secureCookies ? 'https' : 'http';
  return `${proto}://${host}`;
}
