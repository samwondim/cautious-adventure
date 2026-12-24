'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { failure, type ActionResult } from '@/lib/action-result';
import { runDomain } from '@/server/actions/run';
import { getActionStaff } from '@/server/auth/page';
import type { SessionStaff } from '@/server/auth/sessions';
import { getAppContext } from '@/server/context';
import { deleteLoginLog, manageStaff, type StaffAction } from '@/server/domain/staff-admin';

/**
 * Every staff_manage action as a Server Action (PORT_PLAN.md 18.2). Each one re-checks the session and the admin
 * role, validates its input with zod, and calls the same domain function as the legacy `staff_manage` endpoint, so the
 * legacy error codes (name_in_use, pin_in_use, cannot_edit_self, ...) come back unchanged, with a plain message.
 */

const id = z.number().int().positive();
// A wrong-looking name, PIN or role is passed on as text so the domain answers with its own code (`pin_format`, `name_required`).
const text = z.string().max(200);

async function asAdmin<T extends object>(run: (actor: SessionStaff) => T | Promise<T>): Promise<ActionResult<T>> {
  const access = await getActionStaff(['admin']);
  if (!access.ok) return access.result;
  const result = await runDomain(() => run(access.staff));
  if (result.ok) revalidatePath('/admin/staff');
  return result;
}

function manage(schema: z.ZodType<StaffAction>, input: unknown): Promise<ActionResult<{ id?: number }>> | ActionResult {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return failure('invalid_request');
  return asAdmin(async (actor) => manageStaff(await getAppContext(), actor, parsed.data));
}

export async function addStaff(input: { name: string; pin: string; role: string }): Promise<ActionResult<{ id?: number }>> {
  return manage(z.object({ action: z.literal('add'), name: text, pin: text, role: text }), { action: 'add', ...input });
}

export async function setStaffColor(input: { id: number; color: string }): Promise<ActionResult> {
  return manage(z.object({ action: z.literal('set_color'), id, color: text }), { action: 'set_color', ...input });
}

export async function setStaffActive(input: { id: number; active: boolean }): Promise<ActionResult> {
  return manage(z.object({ action: z.literal('set_active'), id, active: z.boolean() }), { action: 'set_active', ...input });
}

export async function renameStaff(input: { id: number; name: string }): Promise<ActionResult> {
  return manage(z.object({ action: z.literal('rename'), id, name: text }), { action: 'rename', ...input });
}

export async function resetStaffPin(input: { id: number; pin: string }): Promise<ActionResult> {
  return manage(z.object({ action: z.literal('reset_pin'), id, pin: text }), { action: 'reset_pin', ...input });
}

export async function deleteStaff(input: { id: number }): Promise<ActionResult> {
  return manage(z.object({ action: z.literal('delete'), id }), { action: 'delete', ...input });
}

/** Delete login-monitor rows by id (the single-row delete, after its Undo toast has closed). */
export async function deleteLoginRows(input: { ids: number[] }): Promise<ActionResult<{ deleted: number }>> {
  const parsed = z.object({ ids: z.array(id).min(1).max(5000) }).safeParse(input);
  if (!parsed.success) return failure('invalid_request');
  return asAdmin(async () => ({ deleted: await deleteLoginLog(await getAppContext(), { ids: parsed.data.ids }) }));
}

/** Delete every row of a login-monitor view ("Everything", "Logins & logouts" or "Failed attempts"). */
export async function deleteLoginView(input: { view: 'all' | 'login' | 'failed' }): Promise<ActionResult<{ deleted: number }>> {
  const parsed = z.object({ view: z.enum(['all', 'login', 'failed']) }).safeParse(input);
  if (!parsed.success) return failure('invalid_request');
  return asAdmin(async () => ({ deleted: await deleteLoginLog(await getAppContext(), { all: true, view: parsed.data.view }) }));
}
