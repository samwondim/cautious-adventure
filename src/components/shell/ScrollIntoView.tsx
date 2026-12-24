'use client';

import { useEffect } from 'react';

/**
 * Brings the element a link pointed at into view (the search opens a page on one row). Only when the target changes, so
 * an edit that refreshes the page does not pull the reader back to it.
 */
export function ScrollIntoView({ selector }: { selector: string }) {
  useEffect(() => {
    // After the frame, so it wins over the router's own scroll to the top of a new page.
    const frame = requestAnimationFrame(() => document.querySelector(selector)?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [selector]);
  return null;
}
