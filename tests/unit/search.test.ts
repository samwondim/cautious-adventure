/** The palette's list and its requests (PORT_PLAN.md section 27). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../src/lib/api/types';
import { isSearchable, matchPages, normalizeQuery, searchGroups, SEARCH_DEBOUNCE_MS, type SearchResponse } from '../../src/lib/search';
import { createSearchSession, type SearchState } from '../../src/lib/search-session';

const found: SearchResponse = {
  orders: [
    { id: 12, table_no: '4', amount_cents: 125000, status: 'completed', at: '2026-12-21T09:00:00.000Z', day: '2026-12-21' },
    { id: 13, table_no: '5', amount_cents: 5000, status: 'pending', at: '2026-12-21T09:05:00.000Z', day: '2026-12-21' },
    { id: 14, table_no: '6', amount_cents: 5000, status: 'cancelled', at: '2026-12-20T22:00:00.000Z', day: '2026-12-21' },
  ],
  staff: [{ id: 3, name: 'Sara', role: 'waitress', active: false }],
  menu: [{ id: 7, name: 'Kitfo', category: 'Food', price_cents: 45000 }],
};

describe('the query', () => {
  it('is trimmed, capped at 100 characters and free of control characters', () => {
    expect(normalizeQuery('  abc \u0000 ')).toBe('abc');
    expect(normalizeQuery('x'.repeat(300))).toHaveLength(100);
  });

  it('needs two characters, or any number', () => {
    for (const q of ['7', '#7', '1234', 'ab']) expect(isSearchable(q), q).toBe(true);
    for (const q of ['', 'a', '#', '%']) expect(isSearchable(q), q).toBe(false);
  });
});

describe('pages', () => {
  const hrefs = (role: 'admin' | 'cashier', q: string) => matchPages(role, q).map((p) => p.href);

  it('lists every page of the role for an empty query', () => {
    expect(hrefs('admin', '')).toEqual(['/reports/daily', '/reports/kitchen', '/reports/receipts', '/admin/staff', '/admin/backups', '/admin/qr', '/cashier', '/kds']);
    expect(hrefs('cashier', '')).toEqual(['/reports/daily', '/cashier']);
  });

  it('finds a page by its name or a keyword, only among the role\u2019s own', () => {
    expect(hrefs('admin', 'sales')).toEqual(['/reports/daily']);
    expect(hrefs('admin', 'QR')).toEqual(['/admin/qr']);
    expect(hrefs('admin', 'kitchen screen')).toEqual(['/kds']);
    expect(hrefs('cashier', 'backups')).toEqual([]);
  });
});

describe('the groups', () => {
  const groups = (role: 'admin' | 'cashier' | 'waitress' | 'kitchen', q = 'zz') => searchGroups(role, q, found);

  it('gives the admin every group, and the cashier only pages and orders whatever the answer holds', () => {
    expect(groups('admin').map((g) => g.id)).toEqual(['orders', 'staff', 'menu']);
    expect(groups('cashier').map((g) => g.id)).toEqual(['orders']);
    expect(groups('waitress')).toEqual([]);
    expect(groups('kitchen')).toEqual([]);
  });

  it('links a finished order to its day in the daily report, an open one to the cashier screen', () => {
    const [orders, staff, menu] = groups('admin');
    expect(orders!.options.map((o) => o.href)).toEqual(['/reports/daily?start=2026-12-21&end=2026-12-21&order=12', '/cashier', '/reports/daily?start=2026-12-21&end=2026-12-21&order=14']);
    expect(orders!.options[0]).toMatchObject({ title: 'Order #12, table 4', detail: 'Completed \u00b7 21 Dec 2026, 12:00', meta: '1,250 Br' });
    expect(staff!.options[0]).toMatchObject({ href: '/admin/staff?staff=3', detail: 'Waitress, inactive' });
    expect(menu!.options[0]).toMatchObject({ href: '/cashier?menu=7', meta: '450 Br' });
  });
});

describe('asking the server', () => {
  let states: SearchState[];
  let calls: { query: string; signal: AbortSignal; answer: (r: ApiResult<SearchResponse>) => Promise<void> }[];
  const fetch = (query: string, signal: AbortSignal) =>
    new Promise<ApiResult<SearchResponse>>((resolve) => {
      calls.push({ query, signal, answer: async (r) => void (resolve(r), await vi.advanceTimersByTimeAsync(0)) });
    });
  const session = () => createSearchSession({ fetch, onState: (s) => states.push(s) });
  const ok: ApiResult<SearchResponse> = { ok: true, ...found };

  beforeEach(() => {
    vi.useFakeTimers();
    states = [];
    calls = [];
  });
  afterEach(() => vi.useRealTimers());

  it('asks once, after typing pauses', async () => {
    const s = session();
    s.query('ki');
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 1);
    s.query('kit');
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    s.query('kit '); // the same query: nothing new
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    expect(calls.map((c) => c.query)).toEqual(['kit']);
    await calls[0]!.answer(ok);
    expect(states.at(-1)).toMatchObject({ status: 'done' });
  });

  it('aborts the older request and never shows its answer', async () => {
    const s = session();
    s.query('old');
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    s.query('newer');
    expect(calls[0]!.signal.aborted).toBe(true);
    await calls[0]!.answer(ok);
    expect(states.at(-1)).toEqual({ status: 'loading' });
  });

  it('is idle below the minimum, and forgets the running request', async () => {
    const s = session();
    s.query('ab');
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    s.query('a');
    await calls[0]!.answer(ok);
    expect(states.at(-1)).toEqual({ status: 'idle' });
  });

  it('says what went wrong in plain words, and lets the same text be asked again', async () => {
    const s = session();
    s.query('ab');
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    await calls[0]!.answer({ ok: false, error: 'network_error' });
    expect(states.at(-1)).toEqual({ status: 'error', message: 'Could not reach the server. Check your connection and try again.' });
    s.query('ab');
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    expect(calls).toHaveLength(2);
  });
});
