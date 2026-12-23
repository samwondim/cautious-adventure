'use client';

import { Expand, LogOut, Minimize2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { notify } from '@/components/origin/notify';
import { ThemeToggle } from '@/components/shell/ThemeToggle';
import { Button } from '@/components/ui/button';
import { apiGet, apiPost } from '@/lib/api/client';
import type { ApiKdsOrder } from '@/lib/api/types';
import { usePolled } from '@/lib/api/use-polled';
import { LiveProvider } from '@/lib/live/provider';
import type { LiveTopic } from '@/lib/live/topics';
import { FLASH_MS, NEW_PULSE_MS, findNewTickets, makeFlash, openCount, pruneFlashes, readyErrorMessage, visibleTickets, type Flash } from '@/lib/screens/kds-board';
import type { Theme } from '@/lib/theme';
import { logoutAction } from '@/server/actions/session';
import { useAlertSound, useNow, useSessionGuard } from '../hooks';
import { LiveIndicator } from '../LiveIndicator';
import { SoundButton } from '../SoundButton';
import { KitchenTicket } from './KitchenTicket';
import { RecentDrawer } from './RecentDrawer';
import { useFullscreen } from './useFullscreen';

/** Poll interval of the legacy kitchen page: used only while the live stream is down. */
export const KDS_POLL_MS = 3000;

const KDS_TOPICS: readonly LiveTopic[] = ['orders', 'menu', 'staff'];

interface KdsProps {
  staffName: string;
  theme: Theme;
}

/** The kitchen display (PORT_PLAN.md 20.3), with the tab's live stream (22.2). */
export function KdsScreen(props: KdsProps) {
  return (
    <LiveProvider topics={KDS_TOPICS}>
      <KdsBoard {...props} />
    </LiveProvider>
  );
}

/** Open tickets, a big READY button per dish, recently served, full screen. */
function KdsBoard({ staffName, theme }: KdsProps) {
  useSessionGuard('/kds');
  const sound = useAlertSound();
  const fullscreen = useFullscreen();
  const [now, bumpNow] = useNow(1000);
  const [board, setBoard] = useState<{ orders: ApiKdsOrder[]; fetchedAt: number } | null>(null);
  const [flashes, setFlashes] = useState<Record<number, Flash>>({});
  const [fresh, setFresh] = useState<ReadonlySet<number>>(new Set());
  const [saving, setSaving] = useState<ReadonlySet<number>>(new Set());
  const [recentOpen, setRecentOpen] = useState(false);
  const known = useRef<Set<number> | null>(null);
  const flashesRef = useRef(flashes);
  useEffect(() => {
    flashesRef.current = flashes;
  }, [flashes]);

  const markNew = useCallback((ids: number[]) => {
    setFresh((prev) => new Set([...prev, ...ids]));
    setTimeout(() => setFresh((prev) => new Set([...prev].filter((id) => !ids.includes(id)))), NEW_PULSE_MS);
  }, []);

  const { error, refresh } = usePolled(() => apiGet<{ orders: ApiKdsOrder[] }>('kds/orders'), KDS_POLL_MS, {
    topics: ['orders', 'menu'],
    // Never overwrite a tap that is still being saved (K1).
    paused: saving.size > 0,
    onData: (data) => {
      const { fresh: ids, known: next } = findNewTickets(known.current, data.orders, flashesRef.current);
      known.current = next;
      if (ids.length) {
        markNew(ids);
        sound.ring();
      }
      setBoard({ orders: data.orders, fetchedAt: Date.now() });
    },
  });

  const tickets = useMemo(() => (board ? visibleTickets(board.orders, board.fetchedAt, flashes, now) : []), [board, flashes, now]);

  async function toggle(itemId: number, makeReady: boolean, orderId: number) {
    const order = board?.orders.find((o) => o.id === orderId);
    const fetchedAt = board?.fetchedAt ?? Date.now();
    setSaving((s) => new Set(s).add(itemId));
    const result = await apiPost<{ order_done: boolean }>(`kds/items/${itemId}/ready`, { ready: makeReady });
    setSaving((s) => {
      const next = new Set(s);
      next.delete(itemId);
      return next;
    });
    if (!result.ok) {
      if (result.error !== 'not_authenticated') notify.error(readyErrorMessage(result.error));
      await refresh();
      return;
    }
    if (result.order_done && order) {
      // An old flash is dropped here; until then `visibleTickets` already ignores it.
      setFlashes((f) => ({ ...pruneFlashes(f, Date.now()), [orderId]: makeFlash(order, fetchedAt, Date.now()) }));
      setTimeout(bumpNow, FLASH_MS + 100);
    }
    await refresh();
  }

  const open = openCount(tickets);
  return (
    <div className="min-h-screen bg-page text-fg">
      <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-line-2 bg-card px-5 py-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-[0.08em] text-accent uppercase">Kitchen display</h1>
          <p className="flex items-center gap-2 text-xs text-muted">
            <LiveIndicator onlyWhenNotLive />
            <span>{staffName}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <span data-testid="open-count" className="rounded-full border border-line bg-hover px-3.5 py-1.5 font-display text-[15px] tracking-[0.04em] text-accent tabular-nums">
            {open} open
          </span>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setRecentOpen(true)}>
            Recent
          </Button>
          <SoundButton sound={sound} label="Activate sound" activeLabel="Sound on" />
          <Button type="button" variant="outline" size="icon" className="size-11" aria-label="Full screen" onClick={fullscreen.toggle}>
            <Expand aria-hidden />
          </Button>
          <ThemeToggle initial={theme} />
          <form action={logoutAction}>
            <Button type="submit" variant="outline" size="icon" className="size-11" aria-label="Sign out">
              <LogOut aria-hidden />
            </Button>
          </form>
        </div>
      </header>

      {error && error !== 'not_authenticated' && (
        <p role="status" className="border-b border-warn-line bg-warn-bg px-5 py-2 text-sm text-warn-ink">
          Connection lost. The tickets below may be out of date. Trying again.
        </p>
      )}

      <main className="grid grid-cols-[repeat(auto-fill,minmax(330px,1fr))] items-start gap-[18px] px-5 pt-[18px] pb-10">
        {board === null ? (
          <p className="col-span-full py-28 text-center font-display text-3xl tracking-[0.2em] text-muted-2 uppercase">Loading orders</p>
        ) : tickets.length === 0 ? (
          <p className="col-span-full py-28 text-center font-display text-3xl tracking-[0.2em] text-muted-2 uppercase">No open orders</p>
        ) : (
          tickets.map((t) => <KitchenTicket key={t.order.id} ticket={t} now={now} isNew={fresh.has(t.order.id)} savingIds={saving} onToggle={toggle} />)
        )}
      </main>

      {fullscreen.state.inFullscreen && (
        <Button type="button" variant="destructive" size="icon" aria-label="Exit full screen" onClick={fullscreen.exit} className="fixed top-2.5 right-2.5 z-50 size-13 rounded-full border-2 border-fg">
          <X aria-hidden className="size-6" />
        </Button>
      )}
      {fullscreen.state.showBack && (
        <Button type="button" onClick={fullscreen.enter} className="fixed top-3.5 left-1/2 z-50 min-h-12 -translate-x-1/2 px-6 text-base">
          <Minimize2 aria-hidden />
          Back to full screen
        </Button>
      )}

      <RecentDrawer open={recentOpen} onOpenChange={setRecentOpen} onRecalled={() => void refresh()} />
    </div>
  );
}
