import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The same `@/` alias as tsconfig.json, so tests can import pages and components.
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    setupFiles: ['tests/helpers/setup.ts'],
    // Cheapest bcrypt cost, so the auth tests stay fast. Production uses 10.
    env: { PIN_BCRYPT_COST: '4' },
  },
});
