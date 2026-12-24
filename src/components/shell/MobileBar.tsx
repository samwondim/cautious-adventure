'use client';

import { Menu } from 'lucide-react';
import { useState, type MouseEvent, type ReactNode } from 'react';
import { SearchIconButton } from '@/components/search/SearchButton';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';

/** Below 900px (tablets held upright, phones) the sidebar is a drawer behind a menu button. */
export function MobileBar({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  /** The layout stays mounted from page to page, so a link has to close the drawer; one opened in a new tab does not. */
  function closeOnLink(e: MouseEvent) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (e.target instanceof Element && e.target.closest('a[href]')) setOpen(false);
  }

  return (
    <div className="no-print sticky top-0 z-30 flex h-12 items-center gap-3 border-b border-line-2 bg-card px-3 min-[900px]:hidden">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Open navigation">
            <Menu aria-hidden />
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="w-[260px] gap-0 border-line-2 bg-card p-0" onClick={closeOnLink}>
          <SheetHeader className="sr-only">
            <SheetTitle>Navigation</SheetTitle>
            <SheetDescription>Pages you can open</SheetDescription>
          </SheetHeader>
          {children}
        </SheetContent>
      </Sheet>
      <span className="font-display text-[15px] font-semibold tracking-[0.08em] uppercase">Origin</span>
      <SearchIconButton className="ml-auto" />
    </div>
  );
}
