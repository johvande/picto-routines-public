import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // `@/` is src/, as in components.json (shadcn/ui).
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    // The API runs on 127.0.0.1:3000 in dev (pnpm dev); the web app calls it on the same origin.
    proxy: { '/v1': 'http://127.0.0.1:3000' },
  },
  test: {
    environment: 'node',
    // e2e/ holds the Playwright specs; `pnpm test:e2e` runs them.
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
});
