'use client';

import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function PrintButton({ label = 'Print', primary = false }: { label?: string; primary?: boolean }) {
  return (
    <Button type="button" variant={primary ? 'default' : 'outline'} onClick={() => window.print()}>
      <Printer aria-hidden />
      {label}
    </Button>
  );
}
