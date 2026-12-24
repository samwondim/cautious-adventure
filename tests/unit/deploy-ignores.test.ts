/**
 * Folders of the server checkout that hold secrets or business data (DEPLOY.md). `docker compose build` sends the
 * whole checkout to the image unless .dockerignore names a folder, and `git add` takes whatever .gitignore does not.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const PRIVATE = ['data', 'storage', 'postgres-data', 'import', 'deploy/letsencrypt'];

describe('private folders on the server', () => {
  it('stay out of the image', () => {
    const lines = readFileSync('.dockerignore', 'utf8').split('\n').map((l) => l.trim());
    for (const folder of PRIVATE) expect(lines, folder).toContain(folder);
    expect(lines).toContain('.env*');
  });

  it('stay out of git, while src/server/import does not', () => {
    const ignored = (file: string) => {
      try {
        execFileSync('git', ['check-ignore', '-q', '--no-index', file]);
        return true;
      } catch {
        return false;
      }
    };
    for (const folder of PRIVATE) expect(ignored(`${folder}/file`), folder).toBe(true);
    expect(ignored('.env')).toBe(true);
    expect(ignored('src/server/import/run-import.ts')).toBe(false);
  });
});
