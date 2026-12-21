'use client';

import Image from 'next/image';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

/** A small photo that opens full size in a dialog (the legacy lightbox). Escape or the close button closes it. */
export function ReceiptThumb({ id, label }: { id: number; label: string }) {
  const src = `/api/receipt_image.php?id=${id}`;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className="block overflow-hidden rounded-badge border border-line-2" aria-label={`Open receipt photo, ${label}`}>
          <Image src={src} alt="" width={44} height={56} unoptimized loading="lazy" className="h-14 w-11 object-cover" />
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] max-w-xl overflow-auto">
        <DialogHeader>
          <DialogTitle className="font-display tracking-[0.04em] uppercase">Receipt photo</DialogTitle>
          <DialogDescription>{label}</DialogDescription>
        </DialogHeader>
        <Image src={src} alt={`Receipt photo, ${label}`} width={800} height={1000} unoptimized className="h-auto w-full rounded-control" />
      </DialogContent>
    </Dialog>
  );
}
