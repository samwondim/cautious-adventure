/**
 * The one fetch wrapper of the cashier and kitchen screens (PORT_PLAN.md 20.5). Every call has an 8 second timeout
 * (audit A17), turns a network failure into `network_error` and a non-JSON answer into `bad_response`, and reports a
 * lost session once. It never throws.
 */
import type { ApiResult } from './types';

export const API_TIMEOUT_MS = 8000;
const BASE = '/api/v1/';

type Body = unknown | FormData;

/** `signal` lets the caller give up early (a newer search replaces an older one). */
export async function apiRequest<T extends object = object>(method: 'GET' | 'POST', path: string, body?: Body, timeoutMs = API_TIMEOUT_MS, signal?: AbortSignal): Promise<ApiResult<T>> {
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort);
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const init: RequestInit = { method, signal: ctrl.signal, credentials: 'same-origin' };
    if (method === 'POST') {
      if (body instanceof FormData) init.body = body;
      else {
        init.headers = { 'Content-Type': 'application/json' };
        init.body = JSON.stringify(body ?? {});
      }
    }
    const res = await fetch(BASE + path, init);
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      return { ok: false, error: 'bad_response', status: res.status };
    }
    if (typeof data !== 'object' || data === null || typeof (data as { ok?: unknown }).ok !== 'boolean') return { ok: false, error: 'bad_response', status: res.status };
    const result = data as ApiResult<T>;
    if (!result.ok && result.error === 'not_authenticated') reportSessionLost();
    return result;
  } catch {
    return { ok: false, error: 'network_error' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export const apiGet = <T extends object = object>(path: string, signal?: AbortSignal): Promise<ApiResult<T>> => apiRequest<T>('GET', path, undefined, API_TIMEOUT_MS, signal);
export const apiPost = <T extends object = object>(path: string, body?: Body): Promise<ApiResult<T>> => apiRequest<T>('POST', path, body);

let lostHandler: (() => void) | null = null;
let lostReported = false;

/** The screen registers what to do when the server says the session is gone (a toast, then the sign-in page). */
export function onSessionLost(handler: (() => void) | null): void {
  lostHandler = handler;
  lostReported = false;
}

/** Also called when the live stream says the session is gone. */
export function reportSessionLost(): void {
  if (lostReported) return;
  lostReported = true;
  lostHandler?.();
}
