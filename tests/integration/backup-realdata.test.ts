/**
 * The round trip on the full legacy snapshot. The snapshot is a secret and is not in git, so this runs
 * only on a machine that has it (and a folder of its receipt photos); elsewhere it is skipped.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { configFromEnv } from '../../src/server/context';
import { createSnapshot } from '../../src/server/domain/backup';
import { runImport } from '../../src/server/import/run-import';
import { loadSnapshot } from '../../src/server/import/snapshot';
import { dbDailyTotals, snapshotDailyTotals, verifyImport } from '../../src/server/import/verify';
import { createTestSchema } from '../helpers/database';
import { HAVE_SNAPSHOT, RECEIPTS, SNAPSHOT } from '../helpers/real-data';

describe.skipIf(!HAVE_SNAPSHOT)('round trip on the full legacy snapshot', () => {
  it('import, export, re-import, verify: every check passes, rows are identical, per-day totals match', { timeout: 120_000 }, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'origin-roundtrip-'));
    const first = await createTestSchema({ migrate: false });
    const second = await createTestSchema({ migrate: false });
    try {
      const original = loadSnapshot(SNAPSHOT);
      const storageA = path.join(dir, 'storage-a');
      await runImport({ snapshot: original, receiptsDir: RECEIPTS, db: first.db, storageDir: storageA });
      const snap = await createSnapshot({ db: first.db, now: () => new Date('2026-12-21T08:00:00.000Z'), config: { ...configFromEnv({}), storageDir: storageA } }, 'manual');

      const exported = loadSnapshot(snap.jsonPath);
      const storageB = path.join(dir, 'storage-b');
      await runImport({ snapshot: exported, receiptsDir: path.join(storageA, 'receipts'), db: second.db, storageDir: storageB });
      const result = await verifyImport(exported, second.db, path.join(storageB, 'receipts'));
      expect(result.checks).toHaveLength(15);
      expect(result.checks.filter((c) => !c.ok)).toEqual([]);
      expect(await dbDailyTotals(second.db)).toEqual(snapshotDailyTotals(original));
      expect(Object.keys(await dbDailyTotals(second.db))).toHaveLength(87);

      // Row for row the same as the legacy file, except what the importer itself changes: menu photos
      // (lost in the export) and the settings (two secrets left out, four new defaults added).
      const raw = JSON.parse(readFileSync(SNAPSHOT, 'utf8')).tables as Record<string, unknown[]>;
      const out = JSON.parse(readFileSync(snap.jsonPath, 'utf8')).tables as Record<string, unknown[]>;
      for (const table of ['orders', 'order_items', 'kds_log', 'payment_receipts', 'requests']) expect(out[table], table).toEqual(raw[table]);
      expect(out.menu_items).toEqual((raw.menu_items as { image: unknown }[]).map((m) => ({ ...m, image: null })));
      const keys = (out.settings as { setting_key: string }[]).map((s) => s.setting_key);
      expect(keys).not.toContain('master_reset_pin_hash');
      expect(keys).not.toContain('scan_key');
      for (const row of raw.settings as { setting_key: string; setting_value: string }[]) {
        if (row.setting_key === 'master_reset_pin_hash' || row.setting_key === 'scan_key') continue;
        expect(out.settings).toContainEqual(row);
      }
    } finally {
      await first.drop();
      await second.drop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
