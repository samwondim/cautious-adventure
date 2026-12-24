'use client';

import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useSessionGuard } from '@/components/screens/hooks';
import { SEARCH_ROLES } from '@/lib/search';
import { isMacPlatform, isTextEntry, searchShortcut } from '@/lib/search-shortcut';
import type { StaffRole } from '@/db/schema';
import { SearchPalette } from './SearchPalette';

export interface SearchControl {
  open: boolean;
  /** Null until the browser has said which platform it is, so the server's render never guesses. */
  mac: boolean | null;
  openSearch: () => void;
}

const SearchContext = createContext<SearchControl | null>(null);

/** Null where there is no search: a waitress, or a page outside the provider. */
export const useSearch = (): SearchControl | null => useContext(SearchContext);

const noSubscription = () => () => {};
const readMac = () => isMacPlatform(navigator.platform || navigator.userAgent);

/** Another dialog (payment, menu manager, a confirmation, the drawer) that is open and not on its way out. */
const otherDialogOpen = () => document.querySelector('[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"])') !== null;

/** On pages with no screen of their own to notice it, a search on an expired session goes to the sign-in page. */
function SessionGuard() {
  useSessionGuard(usePathname() ?? '/');
  return null;
}

/** The global search of the admin and cashier: its keyboard shortcut, its buttons and its palette. */
export function SearchProvider({ role, guardSession = false, children }: { role: StaffRole; guardSession?: boolean; children: ReactNode }) {
  if (!SEARCH_ROLES.includes(role)) return children;
  return (
    <SearchRoot role={role} guardSession={guardSession}>
      {children}
    </SearchRoot>
  );
}

function SearchRoot({ role, guardSession, children }: { role: StaffRole; guardSession: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const mac = useSyncExternalStore(noSubscription, readMac, () => null);
  const openRef = useRef(false);
  /** Where focus was when the palette opened. */
  const opener = useRef<HTMLElement | null>(null);

  function change(next: boolean) {
    openRef.current = next;
    setOpen(next);
  }
  function openSearch() {
    if (openRef.current || otherDialogOpen()) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    change(true);
  }
  const actions = useRef({ openSearch, close: () => change(false) });
  useEffect(() => {
    actions.current = { openSearch, close: () => change(false) };
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = searchShortcut(e, { mac: readMac(), typing: isTextEntry(e.target) });
      if (!action) return;
      e.preventDefault(); // the browser's own Ctrl+K
      if (action === 'swallow') return;
      if (openRef.current) actions.current.close();
      else actions.current.openSearch();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <SearchContext value={{ open, mac, openSearch }}>
      {guardSession && <SessionGuard />}
      {children}
      <SearchPalette role={role} mac={mac} open={open} onOpenChange={change} opener={opener} />
    </SearchContext>
  );
}
