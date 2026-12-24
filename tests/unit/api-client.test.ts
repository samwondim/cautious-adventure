import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_TIMEOUT_MS, apiGet, apiPost, onSessionLost } from '../../src/lib/api/client';

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  onSessionLost(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const answer = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

describe('the api client', () => {
  it('sends JSON to /api/v1 with the same-origin cookie and returns the body', async () => {
    fetchMock.mockResolvedValueOnce(answer({ ok: true, id: 4 }));
    expect(await apiPost('orders', { table_no: '1' })).toEqual({ ok: true, id: 4 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/v1/orders');
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{"table_no":"1"}' });
  });

  it('sends a FormData as it is, with no JSON header', async () => {
    fetchMock.mockResolvedValueOnce(answer({ ok: true }));
    const form = new FormData();
    await apiPost('menu', form);
    expect(fetchMock.mock.calls[0]![1].body).toBe(form);
    expect(fetchMock.mock.calls[0]![1].headers).toBeUndefined();
  });

  it('turns a network failure into network_error, and a page that is not JSON into bad_response with the status', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    expect(await apiGet('orders')).toEqual({ ok: false, error: 'network_error' });
    fetchMock.mockResolvedValueOnce(answer('<html>bad gateway</html>', 502));
    expect(await apiGet('orders')).toEqual({ ok: false, error: 'bad_response', status: 502 });
    fetchMock.mockResolvedValueOnce(answer({ nothing: true }));
    expect((await apiGet('orders')).ok).toBe(false);
  });

  it('gives up after 8 seconds (audit A17) so a hung request cannot freeze a screen', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce((_url: string, init: RequestInit) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
    const pending = apiGet('kds/orders');
    await vi.advanceTimersByTimeAsync(API_TIMEOUT_MS);
    expect(await pending).toEqual({ ok: false, error: 'network_error' });
    expect(API_TIMEOUT_MS).toBe(8000);
  });

  it('gives up when the caller aborts, before or during the request', async () => {
    fetchMock.mockImplementation((_url: string, init: RequestInit) =>
      new Promise((_, reject) => (init.signal!.aborted ? reject(new DOMException('aborted', 'AbortError')) : init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))),
    );
    const caller = new AbortController();
    const pending = apiGet('search?q=ab', caller.signal);
    caller.abort();
    expect(await pending).toEqual({ ok: false, error: 'network_error' });
    expect(await apiGet('search?q=ab', caller.signal)).toEqual({ ok: false, error: 'network_error' });
  });

  it('reports a lost session once, however many calls fail', async () => {
    const lost = vi.fn();
    onSessionLost(lost);
    fetchMock.mockImplementation(async () => answer({ ok: false, error: 'not_authenticated' }, 401));
    const results = await Promise.all([apiGet('orders'), apiGet('menu'), apiPost('requests/1/clear')]);
    expect(results.every((r) => !r.ok && r.error === 'not_authenticated')).toBe(true);
    expect(lost).toHaveBeenCalledTimes(1);
  });
});
