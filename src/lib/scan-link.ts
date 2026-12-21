/**
 * What the scanner may follow. A table QR holds a link to `/t` on this very site with a `key` and a `table`. Anything
 * else (another site, another path, a different port, a script URL, plain text) is refused, so a scanned code can never
 * send the guest somewhere else. Returns the path and query to open, or null.
 */
export function tableLinkTarget(scanned: string, siteOrigin: string): string | null {
  let url: URL;
  try {
    url = new URL(scanned.trim(), siteOrigin);
  } catch {
    return null;
  }
  if (url.origin !== new URL(siteOrigin).origin) return null;
  if (url.pathname !== '/t') return null;
  if (!url.searchParams.get('key') || !url.searchParams.get('table')) return null;
  return `${url.pathname}${url.search}`;
}

export const SCAN_PROBLEMS: Record<string, string> = {
  key: "That QR code isn't valid any more. Ask a waiter for the current one.",
  table: 'That link has no table name. Scan the QR code on your table.',
  wait: 'Too many tries from this connection. Please wait a few minutes.',
};
