'use client';

import { Banknote, Camera, CircleCheck, Loader2, Receipt, User, X } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { notify } from '@/components/origin/notify';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiPost } from '@/lib/api/client';
import type { ApiOrder, ConfigResponse } from '@/lib/api/types';
import { failureMessage } from '@/lib/error-messages';
import { formatBirr, formatTime } from '@/lib/format';
import {
  amountsToSend,
  centsToInput,
  checkPayment,
  editSplit,
  isBankMethod,
  parseBirrToCents,
  receiptRequired,
  reclampSplit,
  togglePaymentMethod,
  waitressMethods,
  type PaymentProblem,
} from '@/lib/screens/payment';
import { listWords } from '@/lib/screens/receipt-photo';
import { forgetWaiter, getWaiterNames, isActiveChip, rememberWaiter, type StorageLike } from '@/lib/screens/waiter-names';
import { cn } from '@/lib/utils';
import { ScreenDialog } from '../ScreenDialog';
import { ReceiptCamera } from './ReceiptCamera';

interface Photo {
  id: number;
  previewUrl: string;
  /** An object URL made here, to be revoked. */
  local: boolean;
}

const storage = (): StorageLike | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

/**
 * Complete an order, or (for a waitress) send the receipt to the cashier (PORT_PLAN.md 20.4 C37 to C51). The server
 * recomputes the total from the stored lines and compares the split (A5): the figures here are for the person, and
 * the request carries the amounts the person chose.
 */
export function PaymentDialog({
  order,
  orders,
  role,
  staffName,
  config,
  onClose,
  onDone,
}: {
  /** The order as it was when the dialog opened. */
  order: ApiOrder;
  /** The latest list: the dialog follows the live order while it is still there. */
  orders: readonly ApiOrder[];
  role: 'admin' | 'cashier' | 'waitress';
  staffName: string;
  config: ConfigResponse;
  onClose: () => void;
  onDone: () => void;
}) {
  const isWaitress = role === 'waitress';
  const live = orders.find((o) => o.id === order.id);
  const current = live ?? order;
  const stale = !live;
  const methods = isWaitress ? waitressMethods(config.payment_methods) : config.payment_methods;
  const needsPhoto = receiptRequired(current.needs_receipt, role);

  // The bank methods that already have a photo are chosen when the dialog opens (C40).
  const [initial] = useState(() => {
    const picked: string[] = [];
    const found: Record<string, Photo> = {};
    for (const r of order.receipts) {
      if (picked.length >= 2 || !isBankMethod(config.payment_methods, r.method) || picked.includes(r.method)) continue;
      picked.push(r.method);
      found[r.method] = { id: r.id, previewUrl: `/api/v1/receipts/${r.id}/image`, local: false };
    }
    return { picked, found };
  });
  const [selected, setSelected] = useState<string[]>(initial.picked);
  const [photos, setPhotos] = useState<Record<string, Photo>>(initial.found);
  const [uploading, setUploading] = useState<Record<string, boolean>>({});
  const [tipText, setTipText] = useState('');
  const [tipWaiter, setTipWaiter] = useState(isWaitress ? staffName : (order.waiter_name ?? ''));
  const [tipInvalid, setTipInvalid] = useState(false);
  const [splitFirst, setSplitFirst] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ which: 1 | 2; text: string } | null>(null);
  const [names, setNames] = useState<string[]>(() => getWaiterNames(storage()));
  const [cameraFor, setCameraFor] = useState<string | null>(null);
  const [zoomFor, setZoomFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tipWaiterField = useRef<HTMLInputElement | null>(null);
  const photosRef = useRef(photos);
  const alive = useRef(true);
  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      for (const p of Object.values(photosRef.current)) if (p.local) URL.revokeObjectURL(p.previewUrl);
    };
  }, []);

  const itemsCents = current.total_cents;
  const tipCents = isWaitress ? 0 : parseBirrToCents(tipText);
  const total = itemsCents + tipCents;
  const [a1, a2] = reclampSplit(splitFirst ?? total, total);
  const bankSelected = selected.filter((m) => isBankMethod(config.payment_methods, m));

  function dropPhoto(method: string) {
    setPhotos((p) => {
      if (!p[method]) return p;
      if (p[method].local) URL.revokeObjectURL(p[method].previewUrl);
      const { [method]: _gone, ...rest } = p;
      void _gone;
      return rest;
    });
  }

  function toggle(method: string) {
    const result = togglePaymentMethod(selected, method);
    if (result.refused) return notify.error('You can select up to 2 payment methods.');
    setSelected(result.selected);
    if (result.added) {
      if (result.selected.length === 2) setSplitFirst(total);
      if (isBankMethod(config.payment_methods, method) && needsPhoto) setCameraFor(method);
    } else {
      dropPhoto(method);
    }
    setEditing(null);
  }

  async function upload(method: string, blob: Blob) {
    setCameraFor(null);
    if (!selected.includes(method)) return;
    setUploading((u) => ({ ...u, [method]: true }));
    const form = new FormData();
    form.set('method', method);
    form.set('image', blob, 'receipt.jpg');
    const result = await apiPost<{ receipt: { id: number } }>(`orders/${order.id}/receipts`, form);
    if (!alive.current) return;
    setUploading((u) => {
      const { [method]: _done, ...rest } = u;
      void _done;
      return rest;
    });
    if (result.ok) {
      setPhotos((p) => {
        if (p[method]?.local) URL.revokeObjectURL(p[method].previewUrl);
        return { ...p, [method]: { id: result.receipt.id, previewUrl: URL.createObjectURL(blob), local: true } };
      });
    } else if (result.error !== 'not_authenticated') {
      notify.error(`Receipt photo not saved. ${failureMessage(result)}`);
    }
  }

  const problemText: Record<PaymentProblem, (method?: string) => string> = {
    no_method: () => (isWaitress ? `Choose how the client paid (${listWords(methods.map((m) => m.name))}) and take a photo of the receipt.` : 'Select at least one payment method.'),
    uploading: () => 'The receipt photo is still uploading. Wait a moment.',
    photo_missing: (m) => `Take a photo of the ${m} receipt first. It is required for ${m} payments.`,
    no_bank_method: () => `Choose ${listWords(methods.map((m) => m.name))} and take a photo of the receipt.`,
    tip_without_name: () => "You entered a tip. Write the name of the waiter who received it.",
    split_mismatch: () => `The two payment amounts must add up to the total (${formatBirr(total)}).`,
  };

  async function submitPayment() {
    setError(null);
    setTipInvalid(false);
    if (stale) {
      notify.error('This order popup went stale (it may have just been completed elsewhere). Closing it. Tap Complete again.');
      onClose();
      onDone();
      return;
    }
    const check = checkPayment({
      role,
      methods: config.payment_methods,
      selected,
      uploading: Object.keys(uploading).length > 0,
      photos,
      orderNeedsReceipt: current.needs_receipt,
      tipCents,
      tipWaiter,
      split: [a1, a2],
      totalCents: total,
    });
    if (check) {
      setError(problemText[check.problem](check.method));
      if (check.problem === 'tip_without_name') {
        setTipInvalid(true);
        tipWaiterField.current?.focus();
      }
      return;
    }
    setBusy(true);
    try {
      if (isWaitress) {
        const sent = await apiPost(`orders/${order.id}/receipt-submit`, { methods: bankSelected });
        if (sent.ok) {
          notify.success('Receipt sent to the cashier.');
          onClose();
          onDone();
        } else if (sent.error !== 'not_authenticated') {
          setError(`Could not send the receipt. ${failureMessage(sent)}`);
        }
        return;
      }
      const result = await apiPost(`orders/${order.id}/complete`, {
        methods: selected,
        amounts_cents: amountsToSend(selected.length, total, [a1, a2]),
        tip_cents: tipCents,
        tip_note: tipText.trim(),
        tip_waiter: tipWaiter.trim(),
      });
      if (result.ok) {
        rememberWaiter(storage(), tipWaiter);
        onClose();
        onDone();
      } else if (result.error !== 'not_authenticated') {
        setError(`Could not complete the order. ${failureMessage(result)}`);
      }
    } catch {
      setError('Something went wrong completing this order. Try again, and tell the admin if it keeps happening.');
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  function splitInput(which: 1 | 2, text: string) {
    const [first] = editSplit(which, text, total);
    setSplitFirst(first);
    const typed = parseBirrToCents(text);
    setEditing({ which, text: typed > total ? centsToInput(total) : text });
  }

  return (
    <>
      <ScreenDialog open onOpenChange={(open) => !open && onClose()} title={isWaitress ? 'Send receipt to cashier' : 'Complete order'} description={`Table ${current.table_no}`}>
        <section aria-label="Order" className="rounded-control border border-line-2 bg-hover p-3">
          <p className="flex items-center gap-2 font-display text-base tracking-[0.04em] uppercase">
            Table {current.table_no}
            {current.waiter_name && !isWaitress && (
              <span className="inline-flex items-center gap-1 rounded-badge border border-line bg-card px-2 py-0.5 font-sans text-xs tracking-normal text-muted normal-case">
                <User aria-hidden className="size-3" />
                {current.waiter_name}
              </span>
            )}
          </p>
          <ul className="my-2 text-sm">
            {current.items.map((i) => (
              <li key={i.id} className="flex justify-between gap-2 py-0.5">
                <span>
                  {i.quantity}x {i.item_name}
                </span>
                <span className="tabular-nums">{formatBirr(i.price_cents * i.quantity)}</span>
              </li>
            ))}
          </ul>
          <p className="text-right font-display tracking-[0.04em] uppercase">
            Total: <span className="tabular-nums">{formatBirr(itemsCents)}</span>
          </p>
          {!isWaitress && current.receipt_sent_at && (
            <p className="mt-2 flex items-center gap-2 text-xs text-accent">
              <Receipt aria-hidden className="size-4" />
              Receipt sent{current.receipt_sent_by ? ` by ${current.receipt_sent_by}` : ''} at {formatTime(current.receipt_sent_at)}
            </p>
          )}
        </section>

        <fieldset>
          <legend className="sr-only">Payment methods</legend>
          <div className="flex flex-wrap justify-center gap-3" role="group" aria-label="Payment methods">
            {methods.map((m) => {
              const on = selected.includes(m.name);
              return (
                <button
                  key={m.name}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(m.name)}
                  className={cn('press flex min-h-[104px] w-[92px] flex-col items-center gap-1.5 rounded-card border-2 p-2', on ? 'border-accent bg-hover' : 'border-transparent hover:bg-hover')}
                >
                  {m.icon ? <Image src={m.icon} alt="" width={56} height={56} unoptimized className="size-14 rounded-xl object-cover" /> : <Banknote aria-hidden className="size-14 p-2 text-muted" />}
                  <span className={cn('font-display text-[11px] tracking-[0.08em] uppercase', on ? 'text-accent' : 'text-muted')}>{m.name}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-1 text-center text-xs text-muted">Select up to 2 payment methods.</p>
        </fieldset>

        {!current.needs_receipt ? (
          bankSelected.length > 0 && (
            <p className="flex items-center gap-2 rounded-control border border-ok-line bg-ok-bg px-3 py-2 text-sm">
              <CircleCheck aria-hidden className="size-4 text-ok" />
              No payment receipt needed for {current.table_no}
            </p>
          )
        ) : (
          <ul className="grid gap-2">
            {bankSelected.map((m) => {
              const photo = photos[m];
              if (uploading[m]) {
                return (
                  <li key={m} className="flex items-center gap-2 rounded-control border border-warn-line bg-warn-bg px-3 py-2 text-sm">
                    <Loader2 aria-hidden className="size-4 animate-spin" />
                    Uploading {m} receipt
                  </li>
                );
              }
              return photo ? (
                <li key={m} className="flex items-center justify-between gap-2 rounded-control border border-ok-line bg-ok-bg px-3 py-2 text-sm">
                  <span className="flex items-center gap-2">
                    <button type="button" className="rounded-control" aria-label={`Show the ${m} receipt`} onClick={() => setZoomFor(m)}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- a private receipt or a local object URL */}
                      <img src={photo.previewUrl} alt={`${m} receipt`} className="size-11 rounded-control object-cover" />
                    </button>
                    <CircleCheck aria-hidden className="size-4 text-ok" />
                    {m} receipt uploaded
                  </span>
                  <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={() => setCameraFor(m)}>
                    Retake
                  </Button>
                </li>
              ) : (
                <li key={m} className="flex items-center justify-between gap-2 rounded-control border border-warn-line bg-warn-bg px-3 py-2 text-sm">
                  <span className="flex items-center gap-2">
                    <Camera aria-hidden className="size-4" />
                    {m}: {role === 'admin' ? 'receipt photo optional' : 'photo of the receipt required'}
                  </span>
                  <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={() => setCameraFor(m)}>
                    Take photo
                  </Button>
                </li>
              );
            })}
          </ul>
        )}

        {!isWaitress && selected.length === 2 && (
          <section aria-label="Split" className="grid gap-3 rounded-control border border-line-2 bg-hover p-3">
            {([1, 2] as const).map((which) => (
              <div key={which}>
                <label htmlFor={`split-${which}`} className="mb-1 block font-display text-[11px] tracking-[0.08em] text-accent uppercase">
                  Paid with {selected[which - 1]} (Br)
                </label>
                <Input
                  id={`split-${which}`}
                  name={`split_amount_${which}`}
                  inputMode="decimal"
                  autoComplete="off"
                  className="h-11 tabular-nums"
                  value={editing?.which === which ? editing.text : centsToInput(which === 1 ? a1 : a2)}
                  onChange={(e) => splitInput(which, e.target.value)}
                  onBlur={() => setEditing(null)}
                />
              </div>
            ))}
            <p className="text-center text-xs text-muted">The two amounts must add up to the total below.</p>
          </section>
        )}

        {!isWaitress && (
          <div className="grid gap-3">
            <div>
              <label htmlFor="tip-amount" className="mb-1 block text-sm text-muted">
                Tip amount (Br)
              </label>
              <Input id="tip-amount" name="tip_amount_field" inputMode="decimal" autoComplete="off" placeholder="0" className="h-11" value={tipText} onChange={(e) => setTipText(e.target.value)} />
            </div>
            <div>
              <label htmlFor="tip-waiter" className="mb-1 block text-sm text-muted">
                Tip given to (waiter name)
              </label>
              <Input
                id="tip-waiter"
                ref={tipWaiterField}
                name="tip_waiter_field"
                autoComplete="off"
                placeholder="For example Sara"
                aria-invalid={tipInvalid}
                className="h-11"
                value={tipWaiter}
                onChange={(e) => {
                  setTipWaiter(e.target.value);
                  setTipInvalid(false);
                }}
              />
              {names.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Recent names">
                  {names.map((n) => (
                    <span key={n} className={cn('inline-flex items-center rounded-full border text-xs', isActiveChip(n, tipWaiter) ? 'border-accent text-accent' : 'border-line text-muted')}>
                      <button type="button" className="min-h-9 rounded-l-full pr-1 pl-3" onClick={() => setTipWaiter(n)}>
                        {n}
                      </button>
                      <button type="button" className="grid min-h-9 min-w-9 place-items-center rounded-r-full" aria-label={`Forget ${n}`} onClick={() => setNames(forgetWaiter(storage(), n))}>
                        <X aria-hidden className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <p className="mt-1 text-xs text-muted">Tap a recent name to fill it in, or type a new one.</p>
            </div>
            <dl className="text-sm">
              <div className="flex justify-between py-1">
                <dt>Items total</dt>
                <dd className="tabular-nums">{formatBirr(itemsCents)}</dd>
              </div>
              <div className="flex justify-between py-1">
                <dt>Tip</dt>
                <dd className="tabular-nums">{formatBirr(tipCents)}</dd>
              </div>
              <div className="mt-1 flex justify-between border-t border-line pt-2 font-display text-base tracking-[0.04em] text-accent uppercase">
                <dt>Total to collect</dt>
                <dd className="tabular-nums" data-testid="total-to-collect">
                  {formatBirr(total)}
                </dd>
              </div>
            </dl>
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-control border border-err-line bg-err-bg px-3 py-2 text-[13px] text-err-ink">
            {error}
          </p>
        )}
        <Button type="button" className="min-h-12 w-full" disabled={busy} aria-busy={busy} onClick={submitPayment}>
          {busy && <Loader2 aria-hidden className="animate-spin" />}
          {busy ? (isWaitress ? 'Sending' : 'Saving') : isWaitress ? 'Send to cashier' : 'Complete and save'}
        </Button>
      </ScreenDialog>

      {cameraFor && <ReceiptCamera method={cameraFor} onClose={() => setCameraFor(null)} onUse={(blob) => void upload(cameraFor, blob)} />}
      {zoomFor && photos[zoomFor] && (
        <ScreenDialog open onOpenChange={(open) => !open && setZoomFor(null)} title={`${zoomFor} receipt`} wide>
          {/* eslint-disable-next-line @next/next/no-img-element -- a private receipt or a local object URL */}
          <img src={photos[zoomFor].previewUrl} alt={`${zoomFor} receipt`} className="mx-auto max-h-[75dvh] w-full max-w-[900px] object-contain" />
        </ScreenDialog>
      )}
    </>
  );
}
