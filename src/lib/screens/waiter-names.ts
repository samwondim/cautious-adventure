/** The "tip given to" name chips, kept on the device (PORT_PLAN.md 20.4 C47). Same storage keys as the legacy page. */
export const WAITER_NAMES_KEY = 'originWaiterNames';
export const WAITER_LAST_KEY = 'originLastWaiter';
export const MAX_REMEMBERED = 8;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function getWaiterNames(storage: StorageLike | null): string[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(WAITER_NAMES_KEY) ?? 'null');
    return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === 'string') : [];
  } catch {
    return [];
  }
}

export function getLastWaiter(storage: StorageLike | null): string {
  try {
    return storage?.getItem(WAITER_LAST_KEY) ?? '';
  } catch {
    return '';
  }
}

/** Newest first, no repeats ignoring case, at most 8. Returns the new list. Storage that is unavailable just forgets. */
export function rememberWaiter(storage: StorageLike | null, raw: string): string[] {
  const name = raw.trim();
  const current = getWaiterNames(storage);
  if (!name) return current;
  const names = [name, ...current.filter((n) => n.toLowerCase() !== name.toLowerCase())].slice(0, MAX_REMEMBERED);
  try {
    storage?.setItem(WAITER_NAMES_KEY, JSON.stringify(names));
    storage?.setItem(WAITER_LAST_KEY, name);
  } catch {
    // storage unavailable: the chips just do not persist
  }
  return names;
}

export function forgetWaiter(storage: StorageLike | null, name: string): string[] {
  const names = getWaiterNames(storage).filter((n) => n.toLowerCase() !== name.toLowerCase());
  try {
    storage?.setItem(WAITER_NAMES_KEY, JSON.stringify(names));
  } catch {
    // ignore
  }
  return names;
}

/** The chip that matches what is typed (ignoring case). */
export const isActiveChip = (name: string, typed: string): boolean => name.toLowerCase() === typed.trim().toLowerCase();
