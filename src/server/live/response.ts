/** `GET /api/v1/live` after the guard has passed: the headers of an event stream, or `429` past the limits. */
import { jsonError } from '../auth/http';
import { hashToken, readSessionToken, type SessionStaff } from '../auth/sessions';
import type { AppContext } from '../context';
import { getHub } from './hub';
import { allowedTopics, openLiveStream } from './stream';

export const LIVE_HEADERS: Readonly<Record<string, string>> = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  // `no-transform` keeps Next's own gzip from holding events back in its buffer.
  'Cache-Control': 'no-cache, no-transform',
  'X-Accel-Buffering': 'no',
  Connection: 'keep-alive',
};

export function liveResponse(app: AppContext, req: Request, staff: SessionStaff, requested: string | null): Response {
  const token = readSessionToken(req);
  if (!token) return jsonError('not_authenticated');
  // `Connection: close`: the screen must not keep talking to a process that is on its way out.
  if (getHub(app).stopping) return jsonError('server_stopping', {}, { headers: { Connection: 'close' } });
  const stream = openLiveStream({
    app,
    token,
    sessionId: hashToken(token),
    role: staff.role,
    topics: allowedTopics(staff.role, requested),
    signal: req.signal,
  });
  if (!stream) return jsonError('too_many_streams');
  return new Response(stream, { headers: LIVE_HEADERS });
}
