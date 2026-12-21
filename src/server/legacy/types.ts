import type { Call } from '../auth/guard';

export type LegacyMethod = 'GET' | 'POST';
export type LegacyHandler = (call: Call) => Promise<Response> | Response;

/** One legacy endpoint: the handlers it serves, by HTTP method. */
export type LegacyEndpoint = Partial<Record<LegacyMethod, LegacyHandler>>;
