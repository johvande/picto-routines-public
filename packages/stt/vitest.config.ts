import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Every test file runs with outbound network calls failing (ADR-0082 point 5). The only
    // exception is the live STT test with PICTO_STT_LIVE=1 (src/testing/no-network.ts).
    setupFiles: ['./src/testing/no-network.ts'],
  },
});
