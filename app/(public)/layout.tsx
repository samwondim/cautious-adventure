import type { ReactNode } from 'react';

/** The guest pages keep Origin's own dark look whatever theme staff chose (PORT_PLAN.md 18.3.7). */
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div data-theme="dark" className="min-h-screen bg-page text-fg">
      {children}
    </div>
  );
}
