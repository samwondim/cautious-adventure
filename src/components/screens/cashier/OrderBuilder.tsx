'use client';

import { Minus, Plus, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import type { ApiCustomItem, MenuResponse } from '@/lib/api/types';
import { formatBirr } from '@/lib/format';
import { addCustomItem, addMenuItem, cartTotalCents, decrement, menuKey, quantityOf, removeLine, type Cart } from '@/lib/screens/cart';
import { groupMenu } from '@/lib/screens/menu-groups';
import { cn } from '@/lib/utils';

/**
 * The menu browser and the cart, shared by the manual order and the add-item dialogs (PORT_PLAN.md 20.4 C31 to C33).
 * Prices are shown from the menu the server sent; the request carries ids and quantities only.
 */
export function OrderBuilder({
  menu,
  customItems,
  cart,
  onChange,
  totalLabel,
  customNote,
  children,
}: {
  menu: MenuResponse | null;
  customItems: readonly ApiCustomItem[];
  cart: Cart;
  onChange: (cart: Cart) => void;
  totalLabel: string;
  customNote?: string;
  /** The submit button, under the total. */
  children: ReactNode;
}) {
  const groups = menu ? groupMenu(menu.items, menu.categories) : [];
  return (
    <div className="grid gap-6 min-[900px]:grid-cols-[1.6fr_1fr]">
      <div className="min-w-0">
        {menu === null ? (
          <p className="text-sm text-muted">Loading the menu.</p>
        ) : groups.length === 0 ? (
          <p className="text-sm text-muted">No menu items available.</p>
        ) : (
          <div className="grid gap-5 min-[1100px]:grid-cols-2">
            {groups.map((g) => (
              <section key={g.category} aria-label={g.category} className="break-inside-avoid">
                <h3 className="mb-2 border-b border-line-2 pb-1 font-display text-[12px] font-medium tracking-[0.08em] text-accent uppercase">{g.category}</h3>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2">
                  {g.items.map((item) => {
                    const qty = quantityOf(cart, menuKey(item.id));
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-menu-id={item.id}
                        onClick={() => onChange(addMenuItem(cart, item))}
                        className={cn(
                          'press flex min-h-[72px] flex-col items-start justify-between gap-1 rounded-control border bg-card p-2.5 text-left hover:bg-hover',
                          qty ? 'border-accent bg-hover' : 'border-line',
                        )}
                      >
                        <span className="text-[13px] leading-tight font-semibold">{item.name}</span>
                        <span className="text-xs text-muted tabular-nums">{formatBirr(item.price_cents)}</span>
                        <span className={cn('flex items-center gap-1 font-display text-[11px] tracking-[0.06em] uppercase', qty ? 'text-accent' : 'text-muted')}>
                          {qty ? `${qty}x added` : (<><Plus aria-hidden className="size-3" />Add</>)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
        {customItems.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {customItems.map((c) => (
              <Button key={c.name} type="button" variant="outline" className="min-h-11" onClick={() => onChange(addCustomItem(cart, c.name, c.price_cents))}>
                <Plus aria-hidden />
                {c.name}
                <span className="text-muted tabular-nums">{formatBirr(c.price_cents)}</span>
              </Button>
            ))}
          </div>
        )}
        {customNote && customItems.length > 0 && <p className="mt-2 text-xs text-muted">{customNote}</p>}
      </div>

      <aside
        // On a phone the cart stays at the bottom of the dialog, so the total and the submit button are always in reach.
        className="min-w-0 self-start max-[899px]:sticky max-[899px]:-bottom-6 max-[899px]:z-10 max-[899px]:-mx-6 max-[899px]:max-h-[48dvh] max-[899px]:self-stretch max-[899px]:overflow-y-auto max-[899px]:border-t max-[899px]:border-line max-[899px]:bg-card max-[899px]:px-6 max-[899px]:pt-3 max-[899px]:pb-5 min-[900px]:sticky min-[900px]:top-0"
        aria-label="Cart"
      >
        <ul className="grid gap-1.5">
          {cart.length === 0 && <li className="text-sm text-muted">No items added yet.</li>}
          {cart.map((l) => (
            <li key={l.key} className="flex min-h-11 items-center justify-between gap-2 border-b border-line-2 text-sm">
              <span className="min-w-0 break-words">
                {l.quantity}x {l.name}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <span className="tabular-nums">{formatBirr(l.price_cents * l.quantity)}</span>
                <Button type="button" variant="outline" size="icon-sm" className="size-9" aria-label={`One less ${l.name}`} onClick={() => onChange(decrement(cart, l.key))}>
                  <Minus aria-hidden />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" className="size-9 text-err" aria-label={`Remove ${l.name}`} onClick={() => onChange(removeLine(cart, l.key))}>
                  <X aria-hidden />
                </Button>
              </span>
            </li>
          ))}
        </ul>
        <p className="my-3 text-right font-display text-base tracking-[0.04em] text-accent uppercase">
          {totalLabel}: <span data-testid="cart-total" className="tabular-nums">{formatBirr(cartTotalCents(cart))}</span>
        </p>
        {children}
      </aside>
    </div>
  );
}
