import { Skeleton } from '@/components/ui/skeleton';

/** Shaped like a report: a header, a row of figures, then a table. Shown only when a report takes a moment to load. */
export default function ReportLoading() {
  return (
    <div aria-busy="true" aria-label="Loading the report">
      <Skeleton className="mb-2 h-8 w-64" />
      <Skeleton className="mb-6 h-4 w-48" />
      <Skeleton className="mb-6 h-[74px] w-full" />
      <div className="mb-6 grid grid-cols-2 gap-4 min-[900px]:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[104px] rounded-card" />
        ))}
      </div>
      <Skeleton className="h-72 w-full rounded-card" />
    </div>
  );
}
