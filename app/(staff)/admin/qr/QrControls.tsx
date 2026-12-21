'use client';

import { KeyRound, ListChecks } from 'lucide-react';
import { ConfirmDialog } from '@/components/origin/ConfirmDialog';
import { FormDialog } from '@/components/origin/FormDialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { rotateQrKey, saveQrTableList } from './actions';

/** "Rotate QR key" (or "Create QR key" the first time). A consequence for every printed code, so it asks and waits. */
export function RotateKeyButton({ hasKey }: { hasKey: boolean }) {
  return (
    <ConfirmDialog
      trigger={
        <Button type="button" variant="outline">
          <KeyRound aria-hidden />
          {hasKey ? 'Rotate QR key' : 'Create QR key'}
        </Button>
      }
      title={hasKey ? 'Rotate the QR key?' : 'Create the QR key?'}
      description={
        hasKey ? (
          <>
            <p>Every printed QR code stops working at once, and guests who already scanned lose the call-waiter and bill buttons.</p>
            <p className="mt-2">Print the sheet again and replace the codes on the tables.</p>
          </>
        ) : (
          <p>This makes the secret key the QR codes carry. Then print the sheet and put a code on each table.</p>
        )
      }
      confirmLabel={hasKey ? 'Rotate key' : 'Create key'}
      destructive={hasKey}
      successMessage={hasKey ? 'New QR key made. Print the sheet again.' : 'QR key created.'}
      onConfirm={rotateQrKey}
    />
  );
}

/** Edit which tables get a code: labels separated by commas or line breaks. */
export function TablesButton({ tables }: { tables: string[] }) {
  return (
    <FormDialog
      trigger={
        <Button type="button" variant="outline">
          <ListChecks aria-hidden />
          Edit tables
        </Button>
      }
      title="Edit tables"
      description="One label per line, or separated by commas. Use the name the cashier writes for the table, such as 1, 2, 12 or Garden 1."
      submitLabel="Save tables"
      successMessage={(r) => `Saved ${'count' in r ? String(r.count) : ''} tables.`}
      onSubmit={(data) => saveQrTableList({ text: String(data.get('tables') ?? '') })}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="qr-tables">Tables</Label>
        <Textarea id="qr-tables" name="tables" defaultValue={tables.join('\n')} rows={8} spellCheck={false} required />
      </div>
    </FormDialog>
  );
}
