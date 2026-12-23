/**
 * No jsdom, so this reads the source: every repeated read of the screens names its live topics. One that did not
 * would go on polling while the stream is up (PORT_PLAN.md 22.5).
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { v1Routes } from '../../src/server/v1/routes';

const root = path.join(process.cwd(), 'src/components/screens');
const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.tsx'))
  .map((f) => readFileSync(path.join(root, f), 'utf8'));

describe('the screens and the live stream', () => {
  it('gives every polled read its topics', () => {
    let calls = 0;
    let named = 0;
    for (const source of sources) {
      calls += source.match(/usePolled\(/g)?.length ?? 0;
      named += source.match(/\btopics: \[/g)?.length ?? 0;
    }
    expect(calls).toBeGreaterThan(0);
    expect(named).toBe(calls);
  });

  it('follows the same topics as the route whose versions it compares (23.8)', () => {
    const reads = sources.flatMap((source) =>
      [...source.matchAll(/usePolled\(\(\) => apiGet<[\s\S]*?>\('([^']+)'\)[\s\S]*?\btopics: \[([^\]]*)\]/g)].map((m) => ({
        path: m[1]!,
        topics: [...m[2]!.matchAll(/'([a-z]+)'/g)].map((t) => t[1]),
      })),
    );
    expect(reads.length).toBeGreaterThanOrEqual(7);
    for (const read of reads) {
      const route = v1Routes.find((r) => r.method === 'GET' && r.segments.join('/') === read.path);
      expect(route?.topics, read.path).toEqual(read.topics);
    }
  });
});
