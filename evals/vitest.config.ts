import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Eval tests use the fake embedder only; every outbound network call fails.
    setupFiles: ['./runner/no-network-setup.ts'],
  },
});
