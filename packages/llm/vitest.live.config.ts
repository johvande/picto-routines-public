import { defineConfig } from 'vitest/config';

// Live tests against the dev model (S-12): `pnpm --filter @picto/llm test:live`. Only
// *.live.test.ts files, and without the no-network setup file, because they call the local
// dev model server. Each live test skips itself unless PICTO_LLM_LIVE_TEST=1 is set and the
// server answers on a loopback address. Never part of `pnpm test` or CI.
export default defineConfig({
  test: {
    include: ['src/**/*.live.test.ts'],
    env: { PICTO_LLM_LIVE_RUNNER: '1' },
  },
});
