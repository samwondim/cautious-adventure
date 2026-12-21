/**
 * The round trip on the full legacy snapshot. The snapshot is a secret and is not in git, so this runs
 * only on a machine that has it (and a folder of its receipt photos); elsewhere it is skipped.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb } from '../../src/db/client';
import { configFromEnv } from '../../src/server/context';
import { createSnapshot } from '../../src/server/domain/backup';
import { runImport } from '../../src/server/import/run-import';
import { loadSnapshot } from '../../src/server/import/snapshot';
import { dbDailyTotals, snapshotDailyTotals, verifyImport } from '../../src/server/import/verify';

const SNAPSHOT = process.env.ORIGIN_SNAPSHOT ?? '/Users/prom2/Downloads/snapshot_manual_2026-12-18_110032.json';
const RECEIPTS = process.env.ORIGIN_RECEIPTS ?? path.join(process.cwd(), 'data/dev/storage/receipts');

describe.skipIf(!existsSync(SNAPSHOT) || !existsSync(RECEIPTS))('round trip on the full legacy snapshot', () => {
  it('import, export, re-import, verify: every check passes, rows are identical, per-day totals match', { timeout: 120_000 }, () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'origin-roundtrip-'));
    try {
      const original = loadSnapshot(SNAPSHOT);
      const a = { outFile: path.join(dir, 'a.db'), storageDir: path.join(dir, 'storage-a') };
      runImport({ snapshot: original, receiptsDir: RECEIPTS, ...a });
      const db = openDb(a.outFile);
      const snap = createSnapshot({ db, now: () => new Date('2026-12-21T08:00:00.000Z'), config: { ...configFromEnv({}), storageDir: a.storageDir } }, 'manual');
      db.$client.close();

      const exported = loadSnapshot(snap.jsonPath);
      const b = { outFile: path.join(dir, 'b.db'), storageDir: path.join(dir, 'storage-b') };
      runImport({ snapshot: exported, receiptsDir: path.join(a.storageDir, 'receipts'), ...b });
      const restored = openDb(b.outFile);
      const result = verifyImport(exported, restored, path.join(b.storageDir, 'receipts'));
      expect(result.checks.filter((c) => !c.ok)).toEqual([]);
      expect(dbDailyTotals(restored)).toEqual(snapshotDailyTotals(original));
      restored.$client.close();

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
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
