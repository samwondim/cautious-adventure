/**
 * Master reset (PORT_PLAN.md section 6 and 17, audit A10). Admin only, and only with the master reset PIN
 * (bcrypt hash in the `master_reset_pin_hash` setting). In order:
 *   1. the PIN is checked; wrong guesses count toward lockout (`resetpin:<admin id>`);
 *   2. a snapshot is written to disk and recorded; if that fails nothing is deleted (`snapshot_failed`);
 *   3. one transaction deletes order events, order items, receipt rows, requests and orders;
 *   4. the receipt photos move to `<storageDir>/backups/receipts-reset-<stamp>/`, never deleted;
 *   5. one line goes to `<storageDir>/backups/reset-log.jsonl`.
 * `kds_log` (kitchen timing history, no link to orders) and everything else (menu, settings, staff, login log) stay.
 */
import { writeTransaction } from '../../db/client';
import { appendFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { orderEvents, orderItems, orders, paymentReceipts, requests } from '../../db/schema';
import { beginAttempt, clearAttempts } from '../auth/lockout';
import { verifyPin } from '../auth/pin';
import type { AppContext } from '../context';
import { legacyGeneratedAt } from '../import/convert';
import { backupError, backupsDir, createSnapshot, ensureBackupsDir, SAFE_BACKUP_NAME, snapshotStamp } from './backup';
import { DomainError } from './errors';
import { receiptsDir } from './receipt-files';
import { getSetting } from './settings';
import { errorMessage } from '../errors';

export const RESET_PIN_LOCKOUT_LIMIT = 5;
export const RESET_LOG_FILE = 'reset-log.jsonl';

export interface ResetResult {
  snapshot: string;
  deleted: { orders: number; order_items: number; order_events: number; payment_receipts: number; requests: number };
  receipts_moved: number;
  /** Receipt photos that could not be moved (left in place). */
  receipts_not_moved: number;
  receipts_folder: string | null;
}

export async function masterReset(app: AppContext, actor: { id: number; name: string; role: string }, input: { pin: string }): Promise<ResetResult> {
  if (actor.role !== 'admin') throw new DomainError('not_allowed');
  const pin = input.pin.trim();
  if (!pin) throw new DomainError('admin_pin_required');
  const hash = (await getSetting(app.db, 'master_reset_pin_hash'))?.trim();
  if (!hash) throw backupError('reset_not_configured');

  const gate = await beginAttempt(app.db, [{ key: `resetpin:${actor.id}`, limit: RESET_PIN_LOCKOUT_LIMIT }], app.now());
  if (gate.locked) throw new DomainError('too_many_attempts', { retry_after_seconds: gate.retryAfterSeconds });
  if (!(await verifyPin(pin, hash))) throw new DomainError('wrong_admin_pin');
  await clearAttempts(app.db, `resetpin:${actor.id}`); // the right PIN forgets the earlier wrong tries, as a login does

  // Snapshot first, with other writes held off until the delete has committed: nothing can be added in between and
  // be deleted without being in the snapshot. Any failure of the snapshot ends the reset before a row is touched.
  const photos: string[] = [];
  const { snapshot, deleted } = await writeTransaction(app.db, async (tx) => {
    const taken = await createSnapshot(app, 'reset');
    for (const r of await tx.select({ p: paymentReceipts.imagePath }).from(paymentReceipts)) photos.push(r.p);
    return {
      snapshot: taken,
      deleted: {
        order_events: (await tx.delete(orderEvents)).count,
        order_items: (await tx.delete(orderItems)).count,
        payment_receipts: (await tx.delete(paymentReceipts)).count,
        requests: (await tx.delete(requests)).count,
        orders: (await tx.delete(orders)).count,
      },
    };
  });

  // The rows are gone for good; now put the photos aside. A photo that cannot be moved stays where it is.
  const stamp = snapshotStamp(new Date(snapshot.createdAt)); // the same stamp as the snapshot, so the two are easy to pair
  const folderName = `receipts-reset-${stamp}`;
  let moved = 0;
  let notMoved = 0;
  if (photos.length) {
    const target = path.join(backupsDir(app), folderName);
    try {
      mkdirSync(target, { recursive: true, mode: 0o700 });
    } catch {
      // handled below: every move fails and is counted
    }
    for (const name of photos) {
      const from = path.join(receiptsDir(app), name);
      try {
        if (!SAFE_BACKUP_NAME.test(name) || !existsSync(from)) throw new Error('missing');
        renameSync(from, path.join(target, name));
        moved++;
      } catch {
        notMoved++;
      }
    }
  }

  const result: ResetResult = {
    snapshot: snapshot.jsonFile,
    deleted: {
      orders: deleted.orders,
      order_items: deleted.order_items,
      order_events: deleted.order_events,
      payment_receipts: deleted.payment_receipts,
      requests: deleted.requests,
    },
    receipts_moved: moved,
    receipts_not_moved: notMoved,
    receipts_folder: photos.length ? folderName : null,
  };

  try {
    ensureBackupsDir(app);
    const line = JSON.stringify({ v: 1, at: legacyGeneratedAt(app.now()), event: 'master_reset', by: { id: actor.id, name: actor.name }, ...result });
    appendFileSync(path.join(backupsDir(app), RESET_LOG_FILE), `${line}\n`, { mode: 0o600, flag: 'a' });
  } catch (err) {
    // The data is already gone and the snapshot is recorded; do not report the reset as failed.
    console.error('reset log failed:', errorMessage(err));
  }
  return result;
}
