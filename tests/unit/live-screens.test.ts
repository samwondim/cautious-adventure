/**
 * No jsdom, so this reads the source: every repeated read of the screens names its live topics. One that did not
 * would go on polling while the stream is up (PORT_PLAN.md 22.5).
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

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
});
