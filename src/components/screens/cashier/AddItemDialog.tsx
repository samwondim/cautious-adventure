'use client';

import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { apiPost } from '@/lib/api/client';
import type { ApiCustomItem, MenuResponse } from '@/lib/api/types';
import { failureMessage } from '@/lib/error-messages';
import { toRequestLines, type Cart } from '@/lib/screens/cart';
import { ScreenDialog } from '../ScreenDialog';
import { OrderBuilder } from './OrderBuilder';

/** Add items to an open order (PORT_PLAN.md 20.4 C21). The cart starts empty every time the dialog opens. */
export function AddItemDialog({ orderId, tableNo, menu, customItems, onClose, onAdded }: { orderId: number; tableNo: string; menu: MenuResponse | null; customItems: readonly ApiCustomItem[]; onClose: () => void; onAdded: () => void }) {
  const [cart, setCart] = useState<Cart>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (!cart.length) return setError('Add at least one item first.');
    setBusy(true);
    const result = await apiPost(`orders/${orderId}/items`, { items: toRequestLines(cart) });
    setBusy(false);
    if (result.ok) {
      onAdded();
      onClose();
    } else if (result.error !== 'not_authenticated') {
      setError(`Could not add the items. ${failureMessage(result)}`);
    }
  }

  return (
    <ScreenDialog open onOpenChange={(open) => !open && onClose()} title={`Add item to table ${tableNo}`} description="The new items are added to this open order." wide>
      <OrderBuilder
        menu={menu}
        customItems={customItems}
        cart={cart}
        onChange={setCart}
        totalLabel="Total to add"
        customNote="These lines are not on the digital menu. They are still recorded on this order and in the CSV report."
      >
        {error && (
          <p role="alert" className="mb-2 rounded-control border border-err-line bg-err-bg px-3 py-2 text-[13px] text-err-ink">
            {error}
          </p>
        )}
        <Button type="button" className="min-h-12 w-full" disabled={busy} aria-busy={busy} onClick={submit}>
          {busy && <Loader2 aria-hidden className="animate-spin" />}
          Add to order
        </Button>
      </OrderBuilder>
    </ScreenDialog>
  );
}
