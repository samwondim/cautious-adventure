import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BUILD_PHASE, getAppContext, setAppContext } from '../../src/server/context';

const ROOT = path.resolve(import.meta.dirname, '../..');

function filesUnder(dir: string, match: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return filesUnder(full, match);
    return match.test(e.name) ? [full] : [];
  });
}

describe('next build never opens the database', () => {
  const saved = process.env.NEXT_PHASE;
  afterEach(() => {
    if (saved === undefined) delete process.env.NEXT_PHASE;
    else process.env.NEXT_PHASE = saved;
    setAppContext(null);
  });

  it('getAppContext refuses to open it while next build runs', () => {
    setAppContext(null);
    process.env.NEXT_PHASE = BUILD_PHASE;
    expect(() => getAppContext()).toThrow(/not opened during next build/);
  });

  it('no page or layout calls getAppContext directly: they await pageAppContext, which stops pre-rendering first', () => {
    const files = filesUnder(path.join(ROOT, 'app'), /^(page|layout|template|default|not-found|error|loading)\.tsx?$/);
    expect(files.length).toBeGreaterThan(5);
    const offenders = files.filter((f) => /\bgetAppContext\b/.test(readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f));
    expect(offenders).toEqual([]);
  });

  it('the page session lookup goes through pageAppContext too', () => {
    const src = readFileSync(path.join(ROOT, 'src/server/auth/page.ts'), 'utf8');
    expect(src).not.toMatch(/\bgetAppContext\b/);
    expect(src).toContain('await pageAppContext()');
  });
});
