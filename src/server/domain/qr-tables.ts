/** The tables that get a QR code (PORT_PLAN.md 18.2: the printable sheet on `/admin/qr`). */
import type { Executor } from './tx';
import { cleanTableLabel } from './table-session';
import { getSetting, setSetting } from './settings';

export const QR_TABLES_SETTING = 'qr_tables';
export const QR_TABLES_MAX = 100;
/**
 * Until the admin sets the list, tables 1 to 27: every one of them has hundreds of orders in the imported history
 * (166 to 683 each). Numbers above 27 appear once or twice and are typos or delivery codes, not tables.
 */
export const DEFAULT_QR_TABLES: readonly string[] = Array.from({ length: 27 }, (_, i) => String(i + 1));

/** Split free text (commas or line breaks) into clean, unique labels. Returns null with the first bad entry when one is not allowed. */
export function parseTableList(text: string): { ok: true; labels: string[] } | { ok: false; bad: string | null } {
  const parts = text
    .split(/[\n,]/)
    .map((p) => p.trim())
    .filter(Boolean);
  const labels: string[] = [];
  for (const part of parts) {
    const label = cleanTableLabel(part);
    if (label === null) return { ok: false, bad: part };
    if (!labels.some((l) => l.toLowerCase() === label.toLowerCase())) labels.push(label);
  }
  if (labels.length === 0 || labels.length > QR_TABLES_MAX) return { ok: false, bad: null };
  return { ok: true, labels };
}

export async function qrTables(db: Executor): Promise<string[]> {
  const stored = await getSetting(db, QR_TABLES_SETTING);
  if (stored) {
    try {
      const list: unknown = JSON.parse(stored);
      if (Array.isArray(list)) {
        const labels = list.map(cleanTableLabel).filter((l): l is string => l !== null);
        if (labels.length) return labels;
      }
    } catch {
      // fall back to the default list
    }
  }
  return [...DEFAULT_QR_TABLES];
}

export async function saveQrTables(db: Executor, labels: string[]): Promise<void> {
  await setSetting(db, QR_TABLES_SETTING, JSON.stringify(labels));
}

/** The link a table's QR code holds. */
export function tableLink(origin: string, key: string, table: string): string {
  return `${origin.replace(/\/+$/, '')}/t?${new URLSearchParams({ key, table }).toString()}`;
}
