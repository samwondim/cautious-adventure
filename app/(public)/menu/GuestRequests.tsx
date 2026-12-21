'use client';

import { BellRing, Loader2, Receipt } from 'lucide-react';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { sendGuestRequest } from './actions';

type Kind = 'waiter' | 'bill';

/** The two guest buttons, shown only after a table QR scan. The answer is written next to them, in plain words. */
export function GuestRequests() {
  const [pending, startTransition] = useTransition();
  const [active, setActive] = useState<Kind | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  function send(kind: Kind) {
    setActive(kind);
    setNote(null);
    startTransition(async () => {
      try {
        const result = await sendGuestRequest({ kind });
        // An open request or the cooldown means the staff already know: reassurance, not an error.
        const informational = !result.ok && (result.error === 'request_already_open' || result.error === 'request_cooldown');
        setNote({ ok: result.ok || informational, text: result.message });
      } catch {
        setNote({ ok: false, text: 'We could not reach the restaurant. Please wave to a waiter.' });
      }
      setActive(null);
    });
  }

  return (
    <section aria-label="Ask the staff" className="mx-auto mb-2 flex max-w-[760px] flex-col gap-2 px-5">
      <div className="grid grid-cols-2 gap-3">
        <Button type="button" size="lg" disabled={pending} aria-busy={pending && active === 'waiter'} onClick={() => send('waiter')}>
          {pending && active === 'waiter' ? <Loader2 aria-hidden className="animate-spin" /> : <BellRing aria-hidden />}
          Call waiter
        </Button>
        <Button type="button" size="lg" variant="outline" disabled={pending} aria-busy={pending && active === 'bill'} onClick={() => send('bill')}>
          {pending && active === 'bill' ? <Loader2 aria-hidden className="animate-spin" /> : <Receipt aria-hidden />}
          Ask for the bill
        </Button>
      </div>
      <p role={note && !note.ok ? 'alert' : 'status'} aria-live="polite" className={`min-h-5 text-center text-[13px] ${note && !note.ok ? 'text-err' : 'text-muted'}`}>
        {note?.text}
      </p>
    </section>
  );
}
