import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Cheapest bcrypt cost, so the auth tests stay fast. Production uses 10.
    env: { PIN_BCRYPT_COST: '4' },
  },
});
