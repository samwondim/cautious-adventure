import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The same `@/` alias as tsconfig.json, so tests can import pages and components.
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    setupFiles: ['tests/helpers/setup.ts'],
    globalSetup: ['tests/helpers/global-setup.ts'],
    // Each test app opens up to 4 connections to the local server, which other projects use too.
    maxWorkers: 6,
    // A test creates and migrates a schema of its own before it starts.
    testTimeout: 20_000,
    hookTimeout: 60_000,
    // Cheapest bcrypt cost, so the auth tests stay fast. Production uses 10.
    env: { PIN_BCRYPT_COST: '4' },
  },
});
