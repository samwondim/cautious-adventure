'use client';

import Image from 'next/image';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

/** The dish photo; a tap opens it large in a dialog (Escape or the close button closes it). */
export function MenuPhoto({ src, name }: { src: string; name: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className="block w-full overflow-hidden rounded-card border border-line sm:w-[44%] sm:max-w-[300px] sm:shrink-0" aria-label={`View a larger photo of ${name}`}>
          <Image src={src} alt={name} width={600} height={600} unoptimized loading="lazy" className="aspect-[16/10] h-auto w-full object-cover sm:aspect-square" />
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl border-line bg-card p-3">
        <DialogTitle className="sr-only">{name}</DialogTitle>
        <DialogDescription className="sr-only">Photo of {name}</DialogDescription>
        <Image src={src} alt={name} width={1200} height={1200} unoptimized className="h-auto max-h-[80vh] w-full rounded-control object-contain" />
        <p className="text-center font-display text-sm tracking-[0.06em] uppercase">{name}</p>
      </DialogContent>
    </Dialog>
  );
}
