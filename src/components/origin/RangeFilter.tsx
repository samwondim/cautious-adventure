import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * The From / To dates of a report. A plain GET form: the range goes into the URL (`?start=&end=`), so a report can be
 * bookmarked and the back button works. Extra query values (a filter) are kept through `hidden`.
 */
export function RangeFilter({ action, start, end, hidden = {}, error }: { action: string; start: string; end: string; hidden?: Record<string, string>; error?: string | null }) {
  return (
    <form method="get" action={action} className="no-print mb-[22px] flex flex-wrap items-end gap-3 rounded-card border border-line-2 bg-card p-3.5 shadow-card">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="range-start">From</Label>
        <Input id="range-start" type="date" name="start" defaultValue={start} required className="w-[160px]" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="range-end">To</Label>
        <Input id="range-end" type="date" name="end" defaultValue={end} required className="w-[160px]" />
      </div>
      <Button type="submit" variant="outline">
        View
      </Button>
      <Button asChild variant="ghost">
        <Link href={action}>Today</Link>
      </Button>
      {error && (
        <p role="alert" className="basis-full text-[13px] text-err">
          {error}
        </p>
      )}
    </form>
  );
}
