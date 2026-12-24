'use client';

import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { SIDEBAR_COOKIE, SIDEBAR_WIDE_QUERY, createSidebarPeek, type SidebarMode } from '@/lib/sidebar';
import { cn } from '@/lib/utils';
import { SIDEBAR_LABEL, SIDEBAR_ROW } from './sidebar-classes';

/** `pinned` is null while the server renders a sidebar with no saved choice: only the browser knows its width. */
const SidebarContext = createContext<{ pinned: boolean | null; toggle: () => void } | null>(null);

function subscribeWidth(onChange: () => void): () => void {
  const query = window.matchMedia(SIDEBAR_WIDE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}
const isWide = () => window.matchMedia(SIDEBAR_WIDE_QUERY).matches;

/**
 * The fixed sidebar from 900px up: the space it takes beside the page (232px pinned open, 64px collapsed) and the
 * panel inside it, which opens over the page while a collapsed sidebar is hovered or holds keyboard focus. The widths
 * are decided by CSS from `data-sidebar`, so the server's render is already right.
 */
export function SidebarFrame({ initial, children }: { initial: SidebarMode; children: ReactNode }) {
  const [mode, setMode] = useState<SidebarMode>(initial);
  const wide = useSyncExternalStore(subscribeWidth, isWide, () => null);
  const pinned = mode === 'auto' ? wide : mode === 'open';
  const [peek, setPeek] = useState(false);
  const [controller] = useState(() => createSidebarPeek(setPeek));
  const overlay = peek && pinned === false;

  useEffect(() => controller.destroy, [controller]);

  useEffect(() => {
    if (!overlay) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) controller.close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [overlay, controller]);

  function toggle() {
    const next: SidebarMode = (mode === 'auto' ? isWide() : mode === 'open') ? 'collapsed' : 'open';
    document.cookie = `${SIDEBAR_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    setMode(next);
    // Collapsing with the pointer on the button must collapse, not stay open as a hover.
    if (next === 'collapsed') controller.close();
  }

  return (
    <SidebarContext value={{ pinned, toggle }}>
      <aside
        data-sidebar={mode}
        data-peek={overlay || undefined}
        className="no-print sticky top-0 z-40 hidden h-screen w-16 shrink-0 transition-[width] duration-150 ease-out data-[sidebar=open]:w-[232px] min-[900px]:block min-[1280px]:data-[sidebar=auto]:w-[232px]"
      >
        <div
          className={cn('absolute inset-y-0 left-0 w-[232px] overflow-hidden border-r border-line-2 bg-card transition-[width,box-shadow] duration-150 ease-out sidebar-rail:w-16', overlay && 'shadow-lg')}
          onPointerEnter={(e) => controller.pointerEnter(e.pointerType)}
          onPointerLeave={(e) => controller.pointerLeave(e.pointerType)}
          onFocus={(e) => controller.focusIn(e.target.matches(':focus-visible'))}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) controller.focusOut();
          }}
        >
          {children}
        </div>
      </aside>
    </SidebarContext>
  );
}

/** Pins the sidebar open or collapses it to the rail, and remembers which. */
export function SidebarToggle() {
  const sidebar = useContext(SidebarContext);
  if (!sidebar) return null;
  const { pinned, toggle } = sidebar;
  const face = (open: boolean, className?: string) => {
    const Icon = open ? PanelLeftClose : PanelLeftOpen;
    return (
      <span className={cn('flex items-center gap-3', className)}>
        <Icon aria-hidden className="size-4 shrink-0" />
        <span className={SIDEBAR_LABEL}>{open ? 'Collapse sidebar' : 'Keep sidebar open'}</span>
      </span>
    );
  };
  return (
    <button type="button" className={SIDEBAR_ROW} aria-label={pinned === null ? 'Toggle sidebar' : pinned ? 'Collapse sidebar' : 'Keep sidebar open'} aria-expanded={pinned ?? undefined} onClick={toggle}>
      {pinned === null ? (
        // No saved choice and not yet in the browser: CSS shows the face that fits the width.
        <>
          {face(false, 'min-[1280px]:hidden')}
          {face(true, 'max-[1279px]:hidden')}
        </>
      ) : (
        face(pinned)
      )}
    </button>
  );
}
