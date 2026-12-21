/** The mark for an empty table cell: muted, and read out as "none" rather than "dash". */
export function NoValue() {
  return (
    <span className="text-muted-2">
      <span aria-hidden>–</span>
      <span className="sr-only">none</span>
    </span>
  );
}
