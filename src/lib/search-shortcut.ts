/** The keys that open and close the global search: Cmd+K on a Mac, Ctrl+K elsewhere (either is accepted). */

export interface ShortcutEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
}

export const isMacPlatform = (platform: string): boolean => /mac|iphone|ipad|ipod/i.test(platform);

/**
 * `toggle` opens or closes the search; `swallow` is the same keys held down, which must not reach the browser either;
 * null leaves the event alone. While a Mac user types in a text field, Ctrl+K deletes to the end of the line, so it
 * stays theirs.
 */
export function searchShortcut(e: ShortcutEvent, context: { mac: boolean; typing: boolean }): 'toggle' | 'swallow' | null {
  if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return null;
  if (context.mac && context.typing && !e.metaKey) return null;
  return e.repeat ? 'swallow' : 'toggle';
}

const NOT_TEXT = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);

/** Whether the focused element takes typed text. */
export function isTextEntry(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; type?: string; isContentEditable?: boolean } | null;
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && !NOT_TEXT.has(el.type ?? 'text');
}
