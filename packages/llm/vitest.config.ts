import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Every test file runs with outbound network calls failing (ADR-0082 point 5).
    setupFiles: ['./src/testing/no-network.ts'],
  },
});
