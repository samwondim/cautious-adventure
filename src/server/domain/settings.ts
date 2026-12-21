import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { settings } from '../../db/schema';

export function getSetting(db: Db, key: string): string | null {
  return db.select({ v: settings.value }).from(settings).where(eq(settings.key, key)).get()?.v ?? null;
}
