import { eq } from 'drizzle-orm';
import type { Executor } from './tx';
import { settings } from '../../db/schema';
import { DEFAULT_SETTINGS } from '../import/defaults';

export async function getSetting(db: Executor, key: string): Promise<string | null> {
  return (await db.select({ v: settings.value }).from(settings).where(eq(settings.key, key)))[0]?.v ?? null;
}

export async function setSetting(db: Executor, key: string, value: string): Promise<void> {
  await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
}

export const DEFAULT_REJECT_WINDOW_SECONDS = 300;

/** Seconds a cashier may still reject an order or remove an item after it was placed. */
export async function rejectWindowSeconds(db: Executor): Promise<number> {
  const raw = (await getSetting(db, 'reject_window_seconds'))?.trim();
  const n = raw ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_REJECT_WINDOW_SECONDS;
}

export interface PaymentMethod {
  name: string;
  needsReceipt: boolean;
  /** A path under `public/` such as `assets/payment/cash.svg`; null when the setting names none. */
  icon: string | null;
}

/** The configured payment methods. A missing or unreadable setting falls back to the legacy four. */
export async function paymentMethods(db: Executor): Promise<PaymentMethod[]> {
  const parse = (raw: unknown): PaymentMethod[] | null => {
    if (!Array.isArray(raw)) return null;
    const out: PaymentMethod[] = [];
    for (const m of raw) {
      if (typeof m !== 'object' || m === null || typeof (m as { name?: unknown }).name !== 'string') return null;
      const icon = (m as { icon?: unknown }).icon;
      out.push({
        name: (m as { name: string }).name,
        needsReceipt: (m as { needs_receipt?: unknown }).needs_receipt === true,
        icon: typeof icon === 'string' && icon.trim() ? icon.trim() : null,
      });
    }
    return out;
  };
  const raw = await getSetting(db, 'payment_methods');
  if (raw) {
    try {
      const parsed = parse(JSON.parse(raw));
      if (parsed) return parsed;
    } catch {
      // fall through to the defaults
    }
  }
  return parse(DEFAULT_SETTINGS.payment_methods)!;
}

export interface CustomItem {
  name: string;
  priceCents: number;
}

/** The configured custom lines (Foil Paper, Take-away Bag). A missing setting falls back to the legacy two. */
export async function customItems(db: Executor): Promise<CustomItem[]> {
  const parse = (raw: unknown): CustomItem[] | null => {
    if (!Array.isArray(raw)) return null;
    const out: CustomItem[] = [];
    for (const c of raw) {
      const e = c as { name?: unknown; price_cents?: unknown };
      if (typeof e?.name !== 'string' || !Number.isInteger(e.price_cents) || (e.price_cents as number) < 0) return null;
      out.push({ name: e.name, priceCents: e.price_cents as number });
    }
    return out;
  };
  const raw = await getSetting(db, 'custom_items');
  if (raw) {
    try {
      const parsed = parse(JSON.parse(raw));
      if (parsed) return parsed;
    } catch {
      // fall through to the defaults
    }
  }
  return parse(DEFAULT_SETTINGS.custom_items)!;
}
