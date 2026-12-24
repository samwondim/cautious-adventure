/**
 * Usage: npx tsx scripts/live-check.ts [--base http://localhost:3100] [--accounts data/dev/test-accounts.txt]
 *
 * The check of the live updates on a BUILT server (PORT_PLAN.md 22.4 step 5), run by hand and not part of the test
 * suite, against a copy of the data only: it places and rejects one order, and adds and deletes one waitress.
 *
 *   npm run build
 *   DATABASE_URL=postgres://%2Ftmp/origin_dev STORAGE_DIR=data/dev/storage npx next start -p 3100
 *
 * The accounts file has one `role name pin` per line (admin, cashier, kitchen). PINs are never printed.
 */
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request, type IncomingMessage } from 'node:http';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

const LIMIT_MS = 1000;

const { values } = parseArgs({
  options: {
    base: { type: 'string', default: 'http://localhost:3100' },
    accounts: { type: 'string', default: 'data/dev/test-accounts.txt' },
  },
});
const base = new URL(values.base);
if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw new Error('This check writes data: run it against a local server only.');

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failures++;
}

const accounts = new Map<string, { name: string; pin: string }>();
for (const line of readFileSync(values.accounts, 'utf8').split('\n')) {
  const m = /^(admin|cashier|waitress|kitchen)\s+(\S+)\s+(\d{4,6})\s*$/.exec(line);
  if (m) accounts.set(m[1]!, { name: m[2]!, pin: m[3]! });
}

async function call(method: 'GET' | 'POST', path: string, cookie: string | null, body?: unknown): Promise<{ status: number; body: Record<string, unknown>; cookie: string | null }> {
  const headers: Record<string, string> = { Origin: base.origin, 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(new URL(path, base), { method, headers, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body: json, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? null };
}

async function login(name: string, pin: string): Promise<string> {
  const res = await call('POST', '/api/legacy/login', null, { username: name, pin });
  if (!res.cookie) throw new Error(`Could not sign in as ${name}: ${String(res.body.error)}`);
  return res.cookie;
}

function account(role: string): Promise<string> {
  const a = accounts.get(role);
  if (!a) throw new Error(`No ${role} account in ${values.accounts}`);
  return login(a.name, a.pin);
}

interface Received {
  event: string;
  data: Record<string, number>;
  at: number;
}

interface Stream {
  label: string;
  status: number;
  headers: IncomingMessage['headers'];
  /** The first event of this name received at or after `since`, waiting up to `timeoutMs`. */
  next(event: string, since: number, timeoutMs: number): Promise<Received | null>;
  ended(): boolean;
  close(): void;
}

/** Raw `node:http`, so that `Accept-Encoding` is exactly what is asked for and nothing is decompressed behind our back. */
function open(label: string, cookie: string | null, encoding: string, query = ''): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Accept: 'text/event-stream', 'Accept-Encoding': encoding };
    if (cookie) headers.Cookie = cookie;
    const req = request(new URL(`/api/v1/live${query}`, base), { headers, agent: false }, (res) => {
      const events: Received[] = [];
      const waiting = new Set<() => void>();
      let buffer = '';
      let ended = false;
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buffer += chunk;
        let end: number;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (event && data) events.push({ event, data: JSON.parse(data) as Record<string, number>, at: performance.now() });
        }
        for (const w of [...waiting]) w();
      });
      res.on('end', () => {
        ended = true;
        for (const w of [...waiting]) w();
      });
      res.on('error', () => undefined);
      resolve({
        label,
        status: res.statusCode ?? 0,
        headers: res.headers,
        ended: () => ended,
        close: () => req.destroy(),
        next(event, since, timeoutMs) {
          return new Promise((done) => {
            const look = () => {
              const found = events.find((e) => e.event === event && e.at >= since);
              if (found) finish(found);
              else if (ended) finish(null);
            };
            const finish = (value: Received | null) => {
              clearTimeout(timer);
              waiting.delete(look);
              done(value);
            };
            const timer = setTimeout(() => finish(null), timeoutMs);
            waiting.add(look);
            look();
          });
        },
      });
    });
    req.on('error', reject);
    req.end();
  });
}

/** Make a write and time how long each stream takes to hear of it, from the moment the request is sent. */
async function timedWrite(what: string, streams: Stream[], write: () => Promise<{ body: Record<string, unknown> }>) {
  const start = performance.now();
  const heard = streams.map((s) => s.next('versions', start, 5000));
  const res = await write();
  const answered = performance.now() - start;
  check(res.body.ok === true, `${what}: the write succeeded (answered in ${answered.toFixed(0)} ms)${res.body.ok ? '' : `: ${String(res.body.error)}`}`);
  for (const [i, event] of (await Promise.all(heard)).entries()) {
    const ms = event ? event.at - start : null;
    check(ms !== null && ms < LIMIT_MS, `${what}: ${streams[i]!.label} heard it ${ms === null ? 'never' : `after ${ms.toFixed(0)} ms`}`);
  }
  return res;
}

async function main(): Promise<void> {
  console.log('Without a session');
  const anonymous = await call('GET', '/api/v1/live', null);
  check(anonymous.status === 401 && anonymous.body.error === 'not_authenticated', `401 not_authenticated (got ${anonymous.status})`);

  const cashierA = await account('cashier');
  const cashierB = await account('cashier');
  const kitchen = await account('kitchen');
  const admin = await account('admin');

  const menu = (await call('GET', '/api/v1/menu', cashierA)).body as { items: { id: number; in_stock: boolean; kds_enabled: boolean }[] };
  const dish = menu.items.find((i) => i.in_stock && i.kds_enabled) ?? menu.items.find((i) => i.in_stock)!;
  const waiters = (await call('GET', '/api/v1/waiters', cashierA)).body as { waiters: { id: number }[] };

  for (const encoding of ['identity', 'gzip']) {
    console.log(`\nAccept-Encoding: ${encoding}`);
    const streams = [
      await open('cashier 1', cashierA, encoding, '?topics=orders,requests,menu,staff,settings'),
      await open('cashier 2', cashierB, encoding, '?topics=orders,requests,menu,staff,settings'),
      await open('kitchen', kitchen, encoding, '?topics=orders,menu,staff,requests'),
    ];
    for (const s of streams) {
      check(s.status === 200 && s.headers['content-type']?.startsWith('text/event-stream') === true, `${s.label}: 200 text/event-stream`);
      check(s.headers['content-encoding'] === undefined, `${s.label}: not compressed (cache-control "${s.headers['cache-control']}")`);
    }
    const first = await Promise.all(streams.map((s) => s.next('versions', 0, LIMIT_MS)));
    check(first.every(Boolean), 'every stream got the current versions at once');
    check(Object.keys(first[2]?.data ?? {}).join() === 'orders,menu,staff', `the kitchen account gets no requests (${Object.keys(first[2]?.data ?? {}).join()})`);

    const table = `LIVE-${Date.now() % 100_000}`;
    await timedWrite('new order', streams, () =>
      call('POST', '/api/v1/orders', cashierA, { table_no: table, items: [{ menu_item_id: dish.id, quantity: 1 }], waiter_id: waiters.waiters[0]?.id ?? 0 }),
    );
    const pending = (await call('GET', '/api/v1/orders', cashierA)).body as { orders: { id: number; table_no: string }[] };
    const made = pending.orders.find((o) => o.table_no === table);
    if (made) await timedWrite('reject order', streams, () => call('POST', `/api/v1/orders/${made.id}/reject`, cashierA, {}));
    else check(false, 'the new order is listed');

    if (encoding === 'gzip') {
      const since = performance.now();
      const ping = await streams[0]!.next('ping', since, 17_000);
      check(ping !== null, `a heartbeat arrived through the server (${ping ? `${((ping.at - since) / 1000).toFixed(1)} s` : 'none'} after the last write)`);
    }
    for (const s of streams) s.close();
    await new Promise((r) => setTimeout(r, 300));
  }

  console.log('\nLimit per session');
  const many: Stream[] = [];
  for (let i = 0; i < 5; i++) many.push(await open(`stream ${i + 1}`, cashierA, 'identity'));
  check(many.slice(0, 4).every((s) => s.status === 200), 'four streams of one session are served');
  check(many[4]!.status === 429, `the fifth gets 429 (got ${many[4]!.status})`);
  for (const s of many) s.close();
  await new Promise((r) => setTimeout(r, 300));
  const again = await open('after closing', cashierA, 'identity');
  check(again.status === 200, 'closing them frees the places');
  again.close();

  console.log('\nDeactivating an account');
  const name = `LiveCheck${Date.now() % 100_000}`;
  let pin = '';
  let id = 0;
  for (let i = 0; i < 20 && !id; i++) {
    pin = String(randomInt(100_000, 1_000_000));
    const added = await call('POST', '/api/legacy/staff_manage', admin, { action: 'add', name, pin, role: 'waitress' });
    if (added.body.ok) id = Number(added.body.id);
    else if (added.body.error !== 'pin_in_use') throw new Error(`Could not add the throw-away account: ${String(added.body.error)}`);
  }
  try {
    const stream = await open('throw-away waitress', await login(name, pin), 'gzip');
    await stream.next('versions', 0, LIMIT_MS);
    const start = performance.now();
    const signedOut = stream.next('signed_out', start, 16_000);
    const res = await call('POST', '/api/legacy/staff_manage', admin, { action: 'set_active', id, active: 0 });
    check(res.body.ok === true, 'the account was deactivated');
    const event = await signedOut;
    check(event !== null && event.at - start < LIMIT_MS, `signed_out ${event ? `after ${(event.at - start).toFixed(0)} ms` : 'never arrived'}`);
    await new Promise((r) => setTimeout(r, 100));
    check(stream.ended(), 'and the server closed the stream');
    stream.close();
  } finally {
    const removed = await call('POST', '/api/legacy/staff_manage', admin, { action: 'delete', id });
    check(removed.body.ok === true, 'the throw-away account was deleted');
  }

  console.log('\nSigning out elsewhere');
  const leaving = await open('cashier 2', cashierB, 'identity');
  await leaving.next('versions', 0, LIMIT_MS);
  const start = performance.now();
  await call('POST', '/api/legacy/logout', cashierB);
  const gone = await leaving.next('signed_out', start, 17_000);
  check(gone !== null, `signed_out ${gone ? `after ${((gone.at - start) / 1000).toFixed(1)} s` : 'never arrived'} (limit: one 15 s heartbeat)`);
  leaving.close();

  for (const cookie of [cashierA, kitchen, admin]) await call('POST', '/api/legacy/logout', cookie);
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
  process.exitCode = failures ? 1 : 0;
}

await main();
