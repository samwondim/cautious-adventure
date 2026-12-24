'use client';

import { BarChart3, ChefHat, FileText, LogOut, Plus, Receipt, Settings2, ShieldCheck, Users, UtensilsCrossed, Ban, UserPlus, Download } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { notify } from '@/components/origin/notify';
import { SearchIconButton } from '@/components/search/SearchButton';
import { useSearch } from '@/components/search/SearchProvider';
import { ThemeToggle } from '@/components/shell/ThemeToggle';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiGet, apiPost } from '@/lib/api/client';
import type { ApiCompletedOrder, ApiOrder, ApiOrderItem, ApiRequestPill, ApiWaiter, ConfigResponse, MenuResponse, OrdersResponse } from '@/lib/api/types';
import { usePolled } from '@/lib/api/use-polled';
import { ERROR_MESSAGES, failureMessage } from '@/lib/error-messages';
import { emptyMemory, enqueueReceipts, nextReceiptPopup, onCompleted, onOrders, type AlertMemory } from '@/lib/screens/alerts';
import { LiveProvider } from '@/lib/live/provider';
import { LIVE_TOPICS } from '@/lib/live/topics';
import { idParam } from '@/lib/query';
import { csvUrl, dailyReportUrl, rangeProblem, reportRange } from '@/lib/screens/report-range';
import { rejectSecondsLeft } from '@/lib/screens/reject-window';
import type { Theme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { logoutAction } from '@/server/actions/session';
import { useAlertSound, useNow, useSessionGuard } from '../hooks';
import { LiveIndicator } from '../LiveIndicator';
import { SoundButton } from '../SoundButton';
import { AddItemDialog } from './AddItemDialog';
import { MasterResetDialog, NoReceiptNamesDialog, RejectPinDialog } from './AdminDialogs';
import { emptyDraft, ManualOrderDialog, type ManualDraft } from './ManualOrderDialog';
import { MenuManagerDialog } from './MenuManagerDialog';
import { OrderCard } from './OrderCard';
import { PaymentDialog } from './PaymentDialog';
import { OrderConfirm, type OrderConfirmation } from './OrderConfirm';
import { RequestPills } from './RequestPills';

/** Poll intervals of the legacy cashier page, in milliseconds: used only while the live stream is down. */
export const POLL = { orders: 4000, completed: 5000, requests: 5000, menu: 6000, waiters: 30_000 } as const;

export interface CashierStaff {
  id: number;
  name: string;
  role: 'admin' | 'cashier' | 'waitress';
}

type Modal =
  | { kind: 'manual' }
  | { kind: 'addItem'; orderId: number; tableNo: string }
  | { kind: 'payment'; order: ApiOrder }
  | { kind: 'reject'; orderId: number; tableNo: string }
  | { kind: 'menu'; itemId?: number }
  | { kind: 'noReceipt' }
  | { kind: 'reset' };

type Confirm = OrderConfirmation;

const ROLE_TAG: Record<CashierStaff['role'], string> = { admin: 'Super Admin', cashier: 'Cashier', waitress: 'Waitress, my orders' };

interface CashierProps {
  staff: CashierStaff;
  config: ConfigResponse;
  theme: Theme;
  today: string;
}

/** The cashier, admin and waitress screen (PORT_PLAN.md 20.4), with the tab's live stream (22.2). */
export function CashierScreen(props: CashierProps) {
  return (
    <LiveProvider topics={LIVE_TOPICS}>
      <CashierBoard {...props} />
    </LiveProvider>
  );
}

/** One page that adapts to the role. */
function CashierBoard({ staff, config, theme, today }: CashierProps) {
  const { role } = staff;
  const isWaitress = role === 'waitress';
  const isAdmin = role === 'admin';
  useSessionGuard('/cashier');
  const sound = useAlertSound();
  const [now] = useNow(isAdmin ? 30_000 : 1000);

  const [board, setBoard] = useState<{ orders: ApiOrder[]; fetchedAt: number } | null>(null);
  const [manualOn, setManualOn] = useState(false);
  const [modal, setModalState] = useState<Modal | null>(null);
  const [confirm, setConfirmState] = useState<Confirm | null>(null);
  const [draft, setDraft] = useState<ManualDraft>(emptyDraft);
  const [range, setRange] = useState({ start: today, end: today });

  // What the receipt popup needs to know without waiting for a render (C28).
  const modalRef = useRef<Modal | null>(null);
  const confirmRef = useRef<Confirm | null>(null);
  const ordersRef = useRef<ApiOrder[]>([]);
  const queueRef = useRef<number[]>([]);
  const memory = useRef<AlertMemory>(emptyMemory);
  const processQueueRef = useRef<() => void>(() => undefined);
  const searching = useSearch()?.open ?? false;
  const searchingRef = useRef(false);
  const menuParam = useSearchParams()?.get('menu') ?? null;

  const setModal = useCallback((m: Modal | null) => {
    modalRef.current = m;
    setModalState(m);
  }, []);
  const setConfirm = useCallback((c: Confirm | null) => {
    confirmRef.current = c;
    setConfirmState(c);
  }, []);
  const afterClose = useCallback(() => {
    // A receipt the waitress sent meanwhile pops up now (C28).
    setTimeout(() => processQueueRef.current(), 400);
  }, []);
  const closeModal = useCallback(() => {
    setModal(null);
    afterClose();
  }, [setModal, afterClose]);
  const closeConfirm = useCallback(() => {
    setConfirm(null);
    afterClose();
  }, [setConfirm, afterClose]);

  useEffect(() => {
    processQueueRef.current = () => {
      if (isWaitress || !queueRef.current.length) return;
      // never interrupt something the cashier is doing
      if (modalRef.current !== null || confirmRef.current !== null || searchingRef.current) return;
      const next = nextReceiptPopup(queueRef.current, ordersRef.current);
      queueRef.current = next.queue;
      const order = next.open === null ? undefined : ordersRef.current.find((o) => o.id === next.open);
      if (order) setModal({ kind: 'payment', order });
    };
  }, [isWaitress, setModal]);

  // A receipt held back while the search was open pops up after it closes.
  useEffect(() => {
    const was = searchingRef.current;
    searchingRef.current = searching;
    if (was && !searching) afterClose();
  }, [searching, afterClose]);

  // `?menu=12`, from the global search: the menu manager on that item. The address is cleared at once, so a reload
  // does not reopen it and the same search result works again.
  useEffect(() => {
    if (menuParam === null) return;
    const open = setTimeout(() => {
      const itemId = idParam(menuParam);
      if (isAdmin && itemId !== null && modalRef.current === null && confirmRef.current === null) setModal({ kind: 'menu', itemId });
      window.history.replaceState(null, '', window.location.pathname);
    }, 0);
    return () => clearTimeout(open);
  }, [menuParam, isAdmin, setModal]);

  const ordersPoll = usePolled(() => apiGet<OrdersResponse>('orders'), POLL.orders, {
    topics: ['orders', 'settings'],
    onData: (data) => {
      const change = onOrders(memory.current, data.orders, role);
      memory.current = change.memory;
      if (change.receiptsToQueue.length) queueRef.current = enqueueReceipts(queueRef.current, change.receiptsToQueue);
      if (change.alert) sound.ring();
      ordersRef.current = data.orders;
      setManualOn(data.waitress_manual);
      setBoard({ orders: data.orders, fetchedAt: Date.now() });
      processQueueRef.current();
    },
  });
  const menuPoll = usePolled(() => apiGet<MenuResponse>('menu'), POLL.menu, { topics: ['menu'] });
  const waitersPoll = usePolled(() => apiGet<{ waiters: ApiWaiter[] }>('waiters'), POLL.waiters, { topics: ['staff'], enabled: !isWaitress });
  const requestsPoll = usePolled(() => apiGet<{ requests: ApiRequestPill[] }>('requests'), POLL.requests, { topics: ['requests'] });
  usePolled(() => apiGet<{ orders: ApiCompletedOrder[] }>('completed'), POLL.completed, {
    topics: ['orders'],
    onData: (data) => {
      const result = onCompleted(memory.current, data.orders, role);
      memory.current = result.memory;
      if (result.alert) sound.ring();
    },
  });

  const menu = menuPoll.data;
  const waiters = waitersPoll.data?.waiters ?? [];
  const refreshOrders = () => void ordersPoll.refresh();
  const visible = (board?.orders ?? []).filter((o) => o.items.length > 0);
  const secondsLeft = (o: ApiOrder) => (isAdmin || !board ? 0 : rejectSecondsLeft(o, board.fetchedAt, now, config.reject_window_seconds));

  // ---- actions ----
  const failed = (verb: string, result: { ok: false; error: string; [k: string]: unknown }) => {
    if (result.error !== 'not_authenticated') notify.error(`Could not ${verb}. ${failureMessage(result)}`);
  };

  async function toggleWaitressOrders() {
    const result = await apiPost<{ enabled: boolean }>('settings/waitress-orders', { enabled: !manualOn });
    if (result.ok) setManualOn(result.enabled);
    else failed('change the setting', result);
  }

  async function clearRequest(id: number) {
    await apiPost(`requests/${id}/clear`);
    await requestsPoll.refresh();
  }

  function openManual() {
    if (isWaitress && !manualOn) return;
    void waitersPoll.refresh();
    setModal({ kind: 'manual' });
  }

  function openPayment(orderId: number) {
    const order = ordersRef.current.find((o) => o.id === orderId);
    if (!order) return void notify.error('That order is no longer available. It may have just been completed or removed.');
    if (isWaitress && !order.needs_receipt) return void notify.error('This order does not need a payment receipt. The cashier completes it.');
    setModal({ kind: 'payment', order });
  }

  function askReject(order: ApiOrder) {
    if (!isAdmin && secondsLeft(order) <= 0) return setModal({ kind: 'reject', orderId: order.id, tableNo: order.table_no });
    setConfirm({ kind: 'reject', order });
  }

  function askReduce(item: ApiOrderItem) {
    setConfirm(item.quantity <= 1 ? { kind: 'remove', item } : { kind: 'reduce', item });
  }

  function downloadCsv() {
    const { start, end } = reportRange(range.start, range.end);
    const problem = rangeProblem(start, end);
    if (problem) return void notify.error(ERROR_MESSAGES[problem]!);
    const link = document.createElement('a');
    link.href = csvUrl(start, end);
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  function openDaily() {
    const { start, end } = reportRange(range.start, range.end);
    window.open(dailyReportUrl(start, end), '_blank', 'noopener');
  }

  return (
    <div className="min-h-screen bg-page text-fg">
      <div className="mx-auto grid max-w-[1600px] gap-4 px-4 py-4 min-[900px]:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-[26px] font-semibold tracking-[0.04em] text-accent uppercase">Origin command center</h1>
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <LiveIndicator />
              <span>
                {staff.name} ({ROLE_TAG[role]})
              </span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <SoundButton sound={sound} label="Activate notifications" activeLabel="Notifications active" />
            <SearchIconButton variant="outline" />
            <ThemeToggle initial={theme} />
            <form action={logoutAction}>
              <Button type="submit" variant="outline" size="icon" className="size-11" aria-label="Sign out">
                <LogOut aria-hidden />
              </Button>
            </form>
          </div>
        </header>

        <RequestPills requests={requestsPoll.data?.requests ?? []} onClear={(id) => void clearRequest(id)} />

        <nav aria-label="Actions" className="flex flex-wrap items-center gap-2">
            {(!isWaitress || manualOn) && (
              <Button type="button" className="min-h-11" onClick={openManual}>
                <Plus aria-hidden />
                Manual order
              </Button>
            )}
            {isAdmin && (
              <>
                <Button type="button" variant="outline" className="min-h-11" onClick={() => setModal({ kind: 'menu' })}>
                  <UtensilsCrossed aria-hidden />
                  Menu manager
                </Button>
                <Button type="button" variant="outline" className={cn('min-h-11', manualOn && 'border-accent text-accent')} aria-pressed={manualOn} title="Let waitresses place their own manual orders (they only ever see their own orders)" onClick={() => void toggleWaitressOrders()}>
                  <UserPlus aria-hidden />
                  Waitress orders: {manualOn ? 'on' : 'off'}
                </Button>
              </>
            )}
            {!isWaitress && (
              <>
                <Button asChild variant="outline" className="min-h-11">
                  <a href="/kds" target="_blank" rel="noopener">
                    <ChefHat aria-hidden />
                    Kitchen screen
                  </a>
                </Button>
                <span className="flex items-center gap-1.5">
                  <label htmlFor="report-start" className="sr-only">
                    Report start date
                  </label>
                  <Input id="report-start" type="date" name="report_date_start_field" autoComplete="off" className="h-11 w-auto" value={range.start} onChange={(e) => setRange({ ...range, start: e.target.value })} />
                  <span className="text-xs text-muted">to</span>
                  <label htmlFor="report-end" className="sr-only">
                    Report end date
                  </label>
                  <Input id="report-end" type="date" name="report_date_end_field" autoComplete="off" className="h-11 w-auto" value={range.end} onChange={(e) => setRange({ ...range, end: e.target.value })} />
                </span>
                {isAdmin && (
                  <Button type="button" variant="outline" className="min-h-11" onClick={downloadCsv}>
                    <Download aria-hidden />
                    Download CSV
                  </Button>
                )}
                <Button type="button" variant="outline" className="min-h-11" onClick={openDaily}>
                  <BarChart3 aria-hidden />
                  Daily reports
                </Button>
              </>
            )}
            {isAdmin && (
              <>
                <Button asChild variant="outline" className="min-h-11">
                  <a href="/reports/receipts" target="_blank" rel="noopener">
                    <Receipt aria-hidden />
                    Payment receipts
                  </a>
                </Button>
                <Button asChild variant="outline" className="min-h-11">
                  <a href="/reports/kitchen" target="_blank" rel="noopener">
                    <FileText aria-hidden />
                    Kitchen report
                  </a>
                </Button>
                <Button asChild variant="outline" className="min-h-11">
                  <a href="/admin/staff" target="_blank" rel="noopener">
                    <Users aria-hidden />
                    Staff and access
                  </a>
                </Button>
                <Button type="button" variant="outline" className="min-h-11" title="Orders under these names (Beu, Lomi...) never ask for a payment receipt" onClick={() => setModal({ kind: 'noReceipt' })}>
                  <Ban aria-hidden />
                  No-receipt names
                </Button>
                <Button asChild variant="outline" className="min-h-11">
                  <a href="/admin/backups" target="_blank" rel="noopener">
                    <ShieldCheck aria-hidden />
                    Backups
                  </a>
                </Button>
                <Button type="button" variant="outline" className="min-h-11 text-err" onClick={() => setModal({ kind: 'reset' })}>
                  <Settings2 aria-hidden />
                  Master reset (wipe all)
                </Button>
              </>
            )}
        </nav>

        <main className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] items-start gap-4">
          {board === null ? (
            <p className="col-span-full text-muted">Loading orders.</p>
          ) : visible.length === 0 ? (
            <p className="col-span-full py-6 text-muted-2">{isWaitress ? 'No orders assigned to you right now.' : 'No active orders.'}</p>
          ) : (
            visible.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                role={role}
                secondsLeft={secondsLeft(order)}
                waitressManual={manualOn}
                onAddItem={(id) => setModal({ kind: 'addItem', orderId: id, tableNo: order.table_no })}
                onOpenPayment={openPayment}
                onReject={() => askReject(order)}
                onRemoveItem={(item) => setConfirm({ kind: 'remove', item })}
                onReduceItem={askReduce}
              />
            ))
          )}
        </main>
      </div>

      {modal?.kind === 'manual' && (
        <ManualOrderDialog
          onClose={closeModal}
          role={role}
          menu={menu}
          customItems={config.custom_items}
          waiters={waiters}
          draft={draft}
          onDraft={setDraft}
          onPlaced={refreshOrders}
        />
      )}
      {modal?.kind === 'addItem' && <AddItemDialog orderId={modal.orderId} tableNo={modal.tableNo} menu={menu} customItems={config.custom_items} onClose={closeModal} onAdded={refreshOrders} />}
      {modal?.kind === 'payment' && <PaymentDialog key={modal.order.id} order={modal.order} orders={board?.orders ?? []} role={role} staffName={staff.name} config={config} onClose={closeModal} onDone={refreshOrders} />}
      {modal?.kind === 'reject' && <RejectPinDialog orderId={modal.orderId} tableNo={modal.tableNo} windowSeconds={config.reject_window_seconds} onClose={closeModal} onDone={refreshOrders} />}
      {modal?.kind === 'menu' && <MenuManagerDialog menu={menu} itemId={modal.itemId} onClose={closeModal} onChanged={() => void menuPoll.refresh()} />}
      {modal?.kind === 'noReceipt' && <NoReceiptNamesDialog onClose={closeModal} onSaved={refreshOrders} />}
      {modal?.kind === 'reset' && <MasterResetDialog onClose={closeModal} />}

      <OrderConfirm confirmation={confirm} onClose={closeConfirm} onNeedPin={(order) => setModal({ kind: 'reject', orderId: order.id, tableNo: order.table_no })} onDone={refreshOrders} />
    </div>
  );
}
