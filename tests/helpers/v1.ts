import { GET as v1Get, POST as v1Post } from '../../app/api/v1/[...path]/route';
import { ORIGIN } from './app';
import type { Person } from './people';

export interface V1Result {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  headers: Headers;
}

interface Options {
  body?: unknown;
  form?: FormData;
  query?: string;
  origin?: string | null;
  signal?: AbortSignal;
}

/** Call `/api/v1/<path>` straight on the route handler, as Next would. */
export async function v1(method: 'GET' | 'POST', path: string, who: Person | null, opts: Options = {}): Promise<V1Result> {
  const res = await v1Raw(method, path, who, opts);
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON (a CSV): keep the text
  }
  return { status: res.status, body, headers: res.headers };
}

export async function v1Raw(method: 'GET' | 'POST', path: string, who: Person | null, opts: Options = {}): Promise<Response> {
  const headers = new Headers({ host: 'localhost:3000', 'user-agent': 'vitest-agent' });
  if (!opts.form) headers.set('content-type', 'application/json');
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin) headers.set('origin', origin);
  if (who) headers.set('cookie', who.cookie);
  const req = new Request(`${ORIGIN}/api/v1/${path}${opts.query ? `?${opts.query}` : ''}`, {
    method,
    headers,
    body: method === 'GET' ? undefined : (opts.form ?? JSON.stringify(opts.body ?? {})),
    signal: opts.signal,
  });
  const handler = method === 'GET' ? v1Get : v1Post;
  return handler(req, { params: Promise.resolve({ path: path.split('/') }) });
}

export const v1Get_ = (path: string, who: Person | null, query?: string) => v1('GET', path, who, { query });
export const v1Post_ = (path: string, who: Person | null, body?: unknown) => v1('POST', path, who, { body });
