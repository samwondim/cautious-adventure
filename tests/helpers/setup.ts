import { vi } from 'vitest';

// `connection()` needs a real Next request scope. Tests render pages and run actions outside one, where it has nothing
// to wait for (PORT_PLAN.md: pages reach the database through `pageAppContext()`, which awaits it).
vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/server')>()), connection: async () => {} }));
