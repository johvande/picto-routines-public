import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Every test file runs with outbound network calls failing, except to the test
    // database (src/testing/no-network.ts).
    setupFiles: ['./src/testing/no-network.ts'],
  },
});
