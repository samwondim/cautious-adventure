import { PageHeader } from '@/components/origin/PageHeader';
import { PrintButton } from '@/components/origin/PrintButton';
import { tableLink } from '@/server/domain/qr-tables';
import { QrCode } from './QrCode';
import { RotateKeyButton, TablesButton } from './QrControls';

/** The printable sheet: one QR code per table, each holding the link `/t?key=...&table=...`. */
export function QrSheetView({ origin, scanKey, tables }: { origin: string; scanKey: string | null; tables: string[] }) {
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'System' }, { label: 'QR codes' }]}
        title="QR codes"
        scope={scanKey ? `${tables.length} ${tables.length === 1 ? 'table' : 'tables'} \u00b7 scanning a code shows the table name on the menu and turns on the guest buttons` : 'No scan key is set yet'}
        actions={
          <>
            <TablesButton tables={tables} />
            <RotateKeyButton hasKey={scanKey !== null} />
            {scanKey && <PrintButton label="Print sheet" primary />}
          </>
        }
      />
      {scanKey === null ? (
        <p className="max-w-xl text-sm text-muted">The QR codes need a scan key. Create one with the button above, then print the sheet and put a code on every table.</p>
      ) : (
        <>
          <p className="no-print mb-4 max-w-2xl text-[13px] text-muted">
            The menu is open to everyone; these codes only tell the system which table a guest sits at. If a code leaks or a table changes hands, make a new key: every printed code stops working at once, so print the sheet again.
          </p>
          <ul className="grid grid-cols-2 gap-4 min-[900px]:grid-cols-3 print:grid-cols-3 print:gap-6">
            {tables.map((table) => (
              <li key={table} className="flex break-inside-avoid flex-col items-center gap-2 rounded-card border border-line-2 bg-card p-4 text-center shadow-card print:border-black print:shadow-none">
                <div className="w-full max-w-[200px]">
                  <QrCode value={tableLink(origin, scanKey, table)} label={`QR code for table ${table}`} />
                </div>
                <p className="font-display text-2xl font-semibold tracking-[0.04em] uppercase">Table {table}</p>
                <p className="text-[12px] text-muted print:text-black">Scan to see the menu, call a waiter or ask for the bill</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

