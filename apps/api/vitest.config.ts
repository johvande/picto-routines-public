import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Drops the database test schemas once after all files (S10-7).
    globalSetup: ['./vitest.db-teardown.ts'],
  },
});
