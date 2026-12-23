'use client';

import { Bell, Check, Receipt } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ApiRequestPill } from '@/lib/api/types';

/** "Call waiter" and "The bill" requests from the tables (PORT_PLAN.md 20.4 C2). The tick clears one. */
export function RequestPills({ requests, onClear }: { requests: readonly ApiRequestPill[]; onClear: (id: number) => void }) {
  if (requests.length === 0) return null;
  return (
    <ul aria-label="Table requests" className="flex flex-wrap gap-2.5">
      {requests.map((r) => {
        const bill = r.type === 'The Bill';
        return (
          <li key={r.id} className="flex min-h-11 items-center gap-2 rounded-control border border-accent bg-hover py-1 pr-1 pl-3 font-display text-sm tracking-[0.06em] uppercase" data-testid="request-pill">
            {bill ? <Receipt aria-hidden className="size-4 text-ok" /> : <Bell aria-hidden className="size-4 text-accent" />}
            <span>
              {r.type} - table {r.table_no}
            </span>
            <Button type="button" variant="ghost" size="icon-sm" className="size-9" aria-label={`Clear ${r.type} for table ${r.table_no}`} onClick={() => onClear(r.id)}>
              <Check aria-hidden />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
