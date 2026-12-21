import type { ReactNode } from 'react';

/** "Completed orders", "Kitchen vs sales": an h2 in the section-title style, with an optional note on the right. */
export function SectionTitle({ children, note, id }: { children: ReactNode; note?: ReactNode; id?: string }) {
  return (
    <div className="mt-8 mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <h2 id={id} className="font-display text-[18px] font-medium tracking-[0.04em] text-fg uppercase">
        {children}
      </h2>
      {note && <p className="text-[13px] text-muted">{note}</p>}
    </div>
  );
}
