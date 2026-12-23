/**
 * The `/api/v1` dispatcher (PORT_PLAN.md section 20.5). A small table of routes, each with its roles, an optional zod
 * body and a `run` that calls the same domain function as the legacy endpoint. The Origin check, the session guard
 * (including the kitchen allow-list, through the legacy endpoint name each route declares), the error mapping and the
 * `{ok, ...}` envelope live here once.
 */
import type { ZodType } from 'zod';
import type { StaffRole } from '../../db/schema';
import { isSameOrigin, isStateChanging } from '../auth/csrf';
import { requireStaff, type Call } from '../auth/guard';
import { json, jsonError, readJson } from '../auth/http';
import type { SessionStaff } from '../auth/sessions';
import type { AppContext } from '../context';
import { DomainError } from '../domain/errors';
import { refusal } from '../legacy/support';

export type V1Method = 'GET' | 'POST';

export interface V1Context<B> {
  app: AppContext;
  call: Call;
  staff: SessionStaff;
  /** Numeric path parameters, for example `{ id: 12 }` for `orders/:id/complete`. */
  params: Record<string, number>;
  body: B;
  query: URLSearchParams;
}

/** An object becomes `{ok:true, ...object}`; a `Response` (file, image, multipart answer) is sent as it is. */
export type V1Result = object | void | Response;

export interface V1Route {
  method: V1Method;
  segments: string[];
  handle(call: Call, params: Record<string, number>): Promise<Response>;
}

interface RouteDefinition<B> {
  method: V1Method;
  /** For example `orders/:id/complete`. `:name` segments are positive integers. */
  path: string;
  /** The name of the legacy endpoint this mirrors: the kitchen allow-list in `requireStaff` is keyed by it. */
  endpoint: string;
  roles: readonly StaffRole[];
  body?: ZodType<B>;
  run(ctx: V1Context<B>): V1Result | Promise<V1Result>;
}

export function route<B = undefined>(def: RouteDefinition<B>): V1Route {
  return {
    method: def.method,
    segments: def.path.split('/'),
    async handle(call, params) {
      const guarded: Call = { ...call, endpoint: def.endpoint };
      const auth = requireStaff(guarded, def.roles);
      if (!auth.ok) return auth.response;

      let body = undefined as B;
      if (def.body) {
        const parsed = def.body.safeParse(await readJson(call.req));
        if (!parsed.success) return jsonError('invalid_request');
        body = parsed.data;
      }
      try {
        const result = await def.run({ app: call.app, call: guarded, staff: auth.staff, params, body, query: new URL(call.req.url).searchParams });
        if (result instanceof Response) return result;
        return json({ ok: true, ...(result ?? {}) });
      } catch (err) {
        if (err instanceof DomainError) return refusal(err);
        throw err;
      }
    },
  };
}

const ID = /^[1-9]\d{0,9}$/;

function match(r: V1Route, parts: string[]): Record<string, number> | null {
  if (r.segments.length !== parts.length) return null;
  const params: Record<string, number> = {};
  for (let i = 0; i < parts.length; i++) {
    const want = r.segments[i]!;
    const got = parts[i]!;
    if (want.startsWith(':')) {
      if (!ID.test(got)) return null;
      params[want.slice(1)] = Number(got);
    } else if (want !== got) {
      return null;
    }
  }
  return params;
}

export async function dispatchV1(app: AppContext, req: Request, routes: readonly V1Route[], parts: string[]): Promise<Response> {
  let pathMatched = false;
  for (const r of routes) {
    const params = match(r, parts);
    if (!params) continue;
    pathMatched = true;
    if (r.method !== req.method) continue;
    if (isStateChanging(req.method) && !isSameOrigin(app, req)) return jsonError('bad_origin');
    try {
      return await r.handle({ app, req, endpoint: '' }, params);
    } catch (err) {
      console.error(`v1 ${req.method} /${parts.join('/')} failed:`, err instanceof Error ? err.message : 'unknown error');
      return jsonError('server_error');
    }
  }
  return pathMatched ? jsonError('method_not_allowed') : jsonError('not_found');
}
