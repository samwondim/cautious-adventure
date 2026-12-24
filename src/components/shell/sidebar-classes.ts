/**
 * The rows of the fixed sidebar. Icons sit at the same x in the rail and in the open sidebar, and labels only fade
 * (`sidebar-rail:`, app/globals.css), so nothing moves under the pointer when the sidebar opens.
 */
export const SIDEBAR_ROW =
  'press flex h-9 w-full items-center gap-3 overflow-hidden rounded-control px-4 text-left font-display text-[13px] tracking-[0.06em] whitespace-nowrap text-muted uppercase hover:bg-hover hover:text-fg';
export const SIDEBAR_LABEL = 'transition-opacity duration-150 sidebar-rail:opacity-0';
