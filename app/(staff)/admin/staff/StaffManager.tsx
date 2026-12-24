'use client';

import { MoreHorizontal } from 'lucide-react';
import { useOptimistic, useState, useTransition } from 'react';
import { ConfirmDialog } from '@/components/origin/ConfirmDialog';
import { DataTable, type Column } from '@/components/origin/DataTable';
import { FormDialog } from '@/components/origin/FormDialog';
import { notify } from '@/components/origin/notify';
import { StatusBadge } from '@/components/origin/StatusBadge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatDateTime } from '@/lib/format';
import { ROLE_LABEL } from '@/lib/nav';
import { cn } from '@/lib/utils';
import type { StaffRow } from '@/server/domain/staff-view';
import { addStaff, deleteStaff, renameStaff, resetStaffPin, setStaffActive, setStaffColor } from './actions';

type Patch = { id: number; name?: string; color?: string };
type Dialog = { kind: 'rename' | 'pin' | 'active' | 'delete'; row: StaffRow } | null;

const ROLE_OPTIONS = [
  { value: 'cashier', label: 'Cashier' },
  { value: 'waitress', label: 'Waitress' },
  { value: 'kitchen', label: 'Kitchen' },
  { value: 'admin', label: 'Super Admin' },
] as const;

/** The Add staff button and its dialog. It waits for the server (a new account is a consequence), then toasts. */
export function AddStaffButton() {
  const [role, setRole] = useState<string>('cashier');
  return (
    <FormDialog
      trigger={<Button type="button">Add staff</Button>}
      title="Add staff"
      description="They sign in on the same screen as everyone else, with this name and PIN. A colour is assigned automatically."
      submitLabel="Add staff"
      successMessage={(r) => `Added ${r && 'name' in r ? String(r.name) : 'the account'}.`}
      onSubmit={async (data) => {
        const name = String(data.get('name') ?? '');
        const result = await addStaff({ name, pin: String(data.get('pin') ?? ''), role });
        return result.ok ? { ok: true, name } : result;
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="new-role">Role</Label>
        <Select value={role} onValueChange={setRole}>
          <SelectTrigger id="new-role" className="w-full" aria-label="Role">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLE_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="new-name">Username</Label>
        <Input id="new-name" name="name" maxLength={50} autoComplete="off" required />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="new-pin">PIN (4 to 6 digits)</Label>
        <Input id="new-pin" name="pin" type="password" inputMode="numeric" maxLength={6} autoComplete="new-password" required />
      </div>
    </FormDialog>
  );
}

export function StaffManager({ staff, currentId, focusId, palette }: { staff: StaffRow[]; currentId: number; focusId: number | null; palette: string[] }) {
  const [rows, patch] = useOptimistic(staff, (state, p: Patch) => state.map((r) => (r.id === p.id ? { ...r, ...(p.name !== undefined ? { name: p.name } : {}), ...(p.color !== undefined ? { color: p.color } : {}) } : r)));
  const [, startTransition] = useTransition();
  const [pending, setPending] = useState<number | null>(null);
  const [flash, setFlash] = useState<number | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);

  /** Reversible edits (colour, rename): the screen changes at once, and rolls back with an explanation if refused. */
  function optimistic(row: StaffRow, change: Patch, run: () => ReturnType<typeof setStaffColor>, failMessage: string) {
    startTransition(async () => {
      setPending(row.id);
      patch(change);
      const result = await run();
      setPending(null);
      if (!result.ok) {
        setFlash(row.id);
        setTimeout(() => setFlash(null), 1200);
        notify.error(`${failMessage} ${result.message}`);
      }
    });
  }

  const columns: Column<StaffRow>[] = [
    { key: 'name', header: 'Username', render: (r) => <span className="font-semibold">{r.name}{r.id === currentId && <span className="ml-2 font-normal text-muted">(you)</span>}</span> },
    { key: 'role', header: 'Role', render: (r) => ROLE_LABEL[r.role] },
    {
      key: 'color',
      header: 'Colour',
      render: (r) => (
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="sm" aria-label={`Change the colour of ${r.name}`}>
              <span aria-hidden className="size-3 rounded-full border border-line" style={r.color ? { backgroundColor: r.color } : undefined} />
              Change
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-3" align="start">
            <p className="mb-2 font-display text-[11px] tracking-[0.08em] text-muted uppercase">Colour for {r.name}</p>
            <div className="grid grid-cols-6 gap-2">
              {palette.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Colour ${hex}${r.color?.toLowerCase() === hex ? ' (current)' : ''}`}
                  aria-pressed={r.color?.toLowerCase() === hex}
                  className={cn('size-7 rounded-full border border-line press', r.color?.toLowerCase() === hex && 'outline-2 outline-offset-2 outline-accent')}
                  style={{ backgroundColor: hex }}
                  onClick={() => optimistic(r, { id: r.id, color: hex }, () => setStaffColor({ id: r.id, color: hex }), `Couldn't change the colour of ${r.name}.`)}
                />
              ))}
            </div>
          </PopoverContent>
        </Popover>
      ),
    },
    { key: 'status', header: 'Status', render: (r) => (r.active ? <StatusBadge status="ok">Active</StatusBadge> : <StatusBadge status="warn">Inactive</StatusBadge>) },
    { key: 'login', header: 'Last login', optional: true, render: (r) => <span className="tabular-nums">{r.lastLoginAt ? formatDateTime(r.lastLoginAt) : 'Never'}</span> },
    { key: 'active', header: 'Last active', optional: true, render: (r) => <span className="tabular-nums">{r.lastActiveAt ? formatDateTime(r.lastActiveAt) : 'Never'}</span> },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      align: 'right',
      render: (r) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`Actions for ${r.name}`}>
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setDialog({ kind: 'rename', row: r })}>Rename</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog({ kind: 'pin', row: r })}>Reset PIN</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={r.id === currentId && r.active} onSelect={() => setDialog({ kind: 'active', row: r })}>
              {r.active ? 'Deactivate' : 'Activate'}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" disabled={r.id === currentId} onSelect={() => setDialog({ kind: 'delete', row: r })}>
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];

  const close = (open: boolean) => {
    if (!open) setDialog(null);
  };

  return (
    <>
      <DataTable
        caption="Staff accounts"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        rowAttrs={(r) => ({ 'data-staff-id': String(r.id), 'aria-current': r.id === focusId ? 'true' : undefined })}
        rowClassName={(r) => cn(r.id === focusId && 'bg-hover outline-2 -outline-offset-2 outline-accent', pending === r.id && 'opacity-50', flash === r.id && 'bg-err-bg')}
        empty={{ message: 'No staff accounts yet. Add the first one with Add staff.' }}
        maxHeight={false}
      />
      <p className="mt-2 text-[13px] text-muted">Deactivating someone logs them out within seconds. Deleting one keeps their name on past orders.</p>

      {dialog?.kind === 'rename' && (
        <FormDialog
          key={`rename-${dialog.row.id}`}
          open
          onOpenChange={close}
          title={`Rename ${dialog.row.name}`}
          description="Past orders keep the name they were taken under."
          submitLabel="Rename"
          onSubmit={async (data) => {
            const row = dialog.row;
            const name = String(data.get('name') ?? '').trim();
            if (name === '' || name === row.name) return { ok: true };
            // Reversible: show the new name now and send it; a refusal rolls it back with the reason.
            optimistic(row, { id: row.id, name }, () => renameStaff({ id: row.id, name }), `Couldn't rename ${row.name}.`);
            return { ok: true };
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="rename-name">New username</Label>
            <Input id="rename-name" name="name" defaultValue={dialog.row.name} maxLength={50} autoComplete="off" required />
          </div>
        </FormDialog>
      )}

      {dialog?.kind === 'pin' && (
        <FormDialog
          key={`pin-${dialog.row.id}`}
          open
          onOpenChange={close}
          title={`Reset PIN for ${dialog.row.name}`}
          description="They keep their session; the new PIN is used the next time they sign in."
          submitLabel="Reset PIN"
          successMessage={`PIN changed for ${dialog.row.name}.`}
          onSubmit={(data) => resetStaffPin({ id: dialog.row.id, pin: String(data.get('pin') ?? '') })}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="reset-pin">New PIN (4 to 6 digits)</Label>
            <Input id="reset-pin" name="pin" type="password" inputMode="numeric" maxLength={6} autoComplete="new-password" required />
          </div>
        </FormDialog>
      )}

      {dialog?.kind === 'active' && (
        <ConfirmDialog
          key={`active-${dialog.row.id}`}
          open
          onOpenChange={close}
          title={dialog.row.active ? `Deactivate ${dialog.row.name}?` : `Activate ${dialog.row.name}?`}
          description={dialog.row.active ? `${dialog.row.name} is signed out within seconds and can't sign in until you activate the account again.` : `${dialog.row.name} can sign in again with their PIN.`}
          confirmLabel={dialog.row.active ? 'Deactivate' : 'Activate'}
          destructive={dialog.row.active}
          successMessage={dialog.row.active ? `${dialog.row.name} is deactivated.` : `${dialog.row.name} is active.`}
          onConfirm={() => setStaffActive({ id: dialog.row.id, active: !dialog.row.active })}
        />
      )}

      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          key={`delete-${dialog.row.id}`}
          open
          onOpenChange={close}
          title={`Delete ${dialog.row.name}?`}
          description="Their name stays on past orders, but they can no longer sign in. This cannot be undone."
          confirmLabel="Delete account"
          destructive
          successMessage={`${dialog.row.name} is deleted.`}
          onConfirm={() => deleteStaff({ id: dialog.row.id })}
        />
      )}
    </>
  );
}

