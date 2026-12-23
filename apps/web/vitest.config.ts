import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: true,
    restoreMocks: true,
    testTimeout: 15_000,
    hookTimeout: 15_000,
    coverage: {
      provider: 'v8',
      // Unit coverage is limited to the approved frontend pure-logic scope. Page
      // components, hooks backed by the wallet/auth UI and E2E are excluded and
      // assessed separately (see docs/12-TESTING-AND-QA.md §4).
      include: ['src/lib/**/*.{ts,tsx}', 'src/stores/**/*.ts'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**'],
      reporter: ['text', 'json-summary'],
      thresholds: {
        statements: 80,
        branches: 80,
      },
    },
  },
});
