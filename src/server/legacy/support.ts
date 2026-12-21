/** Small helpers shared by the write endpoints. */
import type { ZodType, z } from 'zod';
import { json, jsonError, readJson } from '../auth/http';
import type { Call } from '../auth/guard';
import { DomainError } from '../domain/errors';

export type Parsed<T> = { ok: true; data: T } | { ok: false; response: Response };

/** Parse a JSON body with a zod schema. A bad body is `invalid_request`. */
export async function parseJson<S extends ZodType>(call: Call, schema: S): Promise<Parsed<z.infer<S>>> {
  const result = schema.safeParse(await readJson(call.req));
  return result.success ? { ok: true, data: result.data } : { ok: false, response: jsonError('invalid_request') };
}

/** Parse the query string with a zod schema. */
export function parseQuery<S extends ZodType>(call: Call, schema: S): Parsed<z.infer<S>> {
  const params = Object.fromEntries(new URL(call.req.url).searchParams);
  const result = schema.safeParse(params);
  return result.success ? { ok: true, data: result.data } : { ok: false, response: jsonError('invalid_request') };
}

/** Read a multipart body. `image_too_large` is answered from the declared length before the body is read. */
export async function parseForm(call: Call, maxBytes: number): Promise<Parsed<FormData>> {
  const declared = Number(call.req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, response: jsonError('image_too_large') };
  try {
    return { ok: true, data: await call.req.formData() };
  } catch {
    return { ok: false, response: jsonError('invalid_request') };
  }
}

export function refusal(err: DomainError): Response {
  const retry = err.extra.retry_after_seconds;
  const headers = typeof retry === 'number' ? { 'Retry-After': String(retry) } : undefined;
  return jsonError(err.code, err.extra, { headers });
}

/** Run a domain action. `{ok:true, ...result}` on success, `{ok:false, error, ...extra}` on a refusal; anything else is a server error. */
export async function respond(action: () => Promise<object | void> | object | void): Promise<Response> {
  try {
    const result = await action();
    return json({ ok: true, ...(result ?? {}) });
  } catch (err) {
    if (err instanceof DomainError) return refusal(err);
    throw err;
  }
}

/** Form fields arrive as strings: read one as text (empty when missing). */
export const field = (form: FormData, name: string): string => {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
};
