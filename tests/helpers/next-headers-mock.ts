/**
 * A stand-in for `next/headers` in page and Server Action tests. Use it from a test file with:
 *
 *   vi.mock('next/headers', async () => (await import('../helpers/next-headers-mock')).nextHeadersMock);
 *
 * then set `request.cookies` / `request.headers` before calling a page or an action.
 */
export const request = {
  cookies: new Map<string, string>(),
  headers: new Headers(),
  /** Cookies a Server Action set, by name (an empty value or Max-Age 0 means "deleted"). */
  written: new Map<string, { value: string; options: Record<string, unknown> }>(),
};

export function resetRequest(): void {
  request.cookies.clear();
  request.headers = new Headers({ 'user-agent': 'vitest-agent' });
  request.written.clear();
}

const store = {
  get: (name: string) => (request.cookies.has(name) ? { name, value: request.cookies.get(name)! } : undefined),
  has: (name: string) => request.cookies.has(name),
  getAll: () => [...request.cookies].map(([name, value]) => ({ name, value })),
  set(nameOrOptions: string | { name: string; value: string; [k: string]: unknown }, value?: string, options: Record<string, unknown> = {}) {
    const entry = typeof nameOrOptions === 'string' ? { name: nameOrOptions, value: value ?? '', options } : { name: nameOrOptions.name, value: nameOrOptions.value, options: nameOrOptions };
    request.written.set(entry.name, { value: entry.value, options: entry.options });
    if (entry.value === '' || entry.options.maxAge === 0) request.cookies.delete(entry.name);
    else request.cookies.set(entry.name, entry.value);
    return store;
  },
  delete(name: string) {
    request.written.set(name, { value: '', options: { maxAge: 0 } });
    request.cookies.delete(name);
    return store;
  },
};

export const nextHeadersMock = {
  cookies: async () => store,
  headers: async () => request.headers,
};

/** `redirect()` throws; run the call and return where it pointed, or null when it did not redirect. */
export async function redirectOf(run: () => unknown): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (err) {
    const digest = (err as { digest?: unknown }).digest;
    if (typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT')) return digest.split(';')[2] ?? null;
    throw err;
  }
}
