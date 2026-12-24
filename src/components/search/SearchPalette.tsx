'use client';

import { Loader2, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { apiGet } from '@/lib/api/client';
import { isSearchable, normalizeQuery, searchGroups, SEARCH_QUERY_MAX, SEARCH_STAFF_ROLES, type SearchOption, type SearchResponse } from '@/lib/search';
import { createSearchSession, type SearchState } from '@/lib/search-session';
import { cn } from '@/lib/utils';
import type { StaffRole } from '@/db/schema';

interface Props {
  role: StaffRole;
  mac: boolean | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  opener: RefObject<HTMLElement | null>;
}

/** The search dialog. What is typed lives inside it, so every opening starts empty. */
export function SearchPalette({ role, mac, open, onOpenChange, opener }: Props) {
  /** Off when a result has taken the person elsewhere. */
  const restore = useRef(true);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-[8vh] max-h-[84dvh] translate-y-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 sm:max-w-[560px]"
        onOpenAutoFocus={() => {
          restore.current = true;
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (restore.current && opener.current?.isConnected) opener.current.focus({ preventScroll: true });
        }}
      >
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">Find pages and records. Use the arrow keys to choose and Enter to open.</DialogDescription>
        <PaletteBody
          role={role}
          mac={mac}
          onLeave={() => {
            restore.current = false;
            onOpenChange(false);
          }}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

const askServer = (query: string, signal: AbortSignal) => apiGet<SearchResponse>(`search?q=${encodeURIComponent(query)}`, signal);

/** A click the browser turns into "open in a new tab or window". */
const opensElsewhere = (e: MouseEvent) => e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0;

function PaletteBody({ role, mac, onLeave, onClose }: { role: StaffRole; mac: boolean | null; onLeave: () => void; onClose: () => void }) {
  const router = useRouter();
  const id = useId();
  const listId = `${id}-list`;
  const [query, setQuery] = useState('');
  const [state, setState] = useState<SearchState>({ status: 'idle' });
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [session] = useState(() => createSearchSession({ fetch: askServer, onState: setState }));
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => session.cancel, [session]);

  const groups = searchGroups(role, query, state.status === 'done' ? state.found : null);
  const options = groups.flatMap((g) => g.options);
  const active = Math.max(
    0,
    options.findIndex((o) => o.key === activeKey),
  );
  const activeOption = options[active];
  const optionId = (key: string) => `${id}-${key}`;

  const wanted = SEARCH_STAFF_ROLES.includes(role) ? 'orders, staff and menu items' : 'orders';
  const typed = normalizeQuery(query);
  const count = `${options.length} ${options.length === 1 ? 'result' : 'results'}`;
  const announcement =
    state.status === 'loading' ? 'Searching.' : state.status === 'error' ? state.message : typed === '' ? '' : options.length === 0 ? 'No results.' : `${count}.`;

  function move(to: number) {
    const next = options[to];
    if (!next) return;
    setActiveKey(next.key);
    listRef.current?.querySelector(`[id="${CSS.escape(optionId(next.key))}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function go(option: SearchOption) {
    if (option.href === `${window.location.pathname}${window.location.search}`) {
      // Already there: focus goes back to where it was, and a row the address points at is shown again.
      onClose();
      document.querySelector('tr[aria-current="true"]')?.scrollIntoView({ block: 'center' });
      return;
    }
    onLeave();
    router.push(option.href);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    const n = options.length;
    const target: Record<string, number> = { ArrowDown: (active + 1) % n, ArrowUp: (active - 1 + n) % n, Home: 0, End: n - 1 };
    if (e.key in target) {
      e.preventDefault();
      move(target[e.key]!);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!activeOption) return;
      if (e.metaKey || e.ctrlKey) window.open(activeOption.href, '_blank', 'noopener');
      else go(activeOption);
    }
  }

  return (
    <>
      <div className="flex items-center gap-3 border-b border-line-2 px-4 focus-within:border-accent">
        {state.status === 'loading' ? <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-muted" /> : <Search aria-hidden className="size-4 shrink-0 text-muted" />}
        <input
          autoFocus
          type="text"
          role="combobox"
          aria-label="Search"
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeOption ? optionId(activeOption.key) : undefined}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          maxLength={SEARCH_QUERY_MAX}
          placeholder={`Search pages, ${wanted}`}
          // 16px keeps a phone from zooming in on the field.
          className="h-12 min-w-0 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-muted-2"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveKey(null);
            session.query(e.target.value);
          }}
          onKeyDown={onKeyDown}
        />
        <button type="button" className="press shrink-0 rounded-badge border border-line px-1.5 py-0.5 text-[11px] text-muted hover:bg-hover" aria-label="Close search (Esc)" onClick={onClose}>
          Esc
        </button>
      </div>

      <div className="min-h-0 overflow-y-auto p-2">
        <div ref={listRef} id={listId} role="listbox" aria-label="Results">
          {groups.map((group) => (
            <div key={group.id} role="group" aria-labelledby={`${id}-${group.id}`} className="pb-1">
              <p id={`${id}-${group.id}`} className="px-3 pt-2 pb-1 font-display text-[11px] tracking-[0.08em] text-muted-2 uppercase">
                {group.label}
              </p>
              {group.options.map((option) => {
                const selected = option.key === activeOption?.key;
                return (
                  <a
                    key={option.key}
                    id={optionId(option.key)}
                    href={option.href}
                    role="option"
                    aria-selected={selected}
                    tabIndex={-1}
                    className={cn('flex min-h-11 items-center gap-3 rounded-control border-l-2 border-transparent px-3 py-1.5', selected && 'border-accent bg-hover')}
                    // Movement, not a list that scrolls under a resting pointer, changes the choice.
                    onMouseMove={() => {
                      if (!selected) setActiveKey(option.key);
                    }}
                    onMouseDown={(e) => {
                      if (e.button === 0) e.preventDefault(); // focus stays in the search box
                    }}
                    onClick={(e) => {
                      if (opensElsewhere(e)) return;
                      e.preventDefault();
                      go(option);
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{option.title}</span>
                      {option.detail && <span className="block truncate text-xs text-muted">{option.detail}</span>}
                    </span>
                    {option.meta && <span className="shrink-0 text-[13px] tabular-nums">{option.meta}</span>}
                  </a>
                );
              })}
            </div>
          ))}
        </div>
        {state.status === 'loading' && <p className="px-3 py-2 text-[13px] text-muted">Searching.</p>}
        {state.status === 'error' && <p className="m-1 rounded-control border border-err-line bg-err-bg px-3 py-2 text-[13px] text-err-ink">{state.message}</p>}
        {(state.status === 'done' || state.status === 'idle') && typed !== '' && options.length === 0 && (
          <p className="px-3 py-4 text-[13px] text-muted">{isSearchable(typed) ? `Nothing found for "${typed}".` : `Type at least 2 characters to search ${wanted}.`}</p>
        )}
      </div>

      <p className="border-t border-line-2 px-4 py-2 text-[11px] text-muted-2 max-[639px]:hidden">
        Enter opens. {mac ? '\u2318' : 'Ctrl'}+Enter opens in a new tab.
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </>
  );
}
