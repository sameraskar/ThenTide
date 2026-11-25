// Vitest 5 configuration (task 3.9, design D10 and "Testing Strategy").
// Projects: `domain` (Node environment, pure TypeScript and property tests) and `ui`
// (jsdom + Testing Library for client and synchronous server components).
// Database integration tests (CI only) and Playwright specs are not run here.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = fileURLToPath(new URL('./src/', import.meta.url));

const EXCLUDE = ['**/node_modules/**', '**/.next/**', 'tests/e2e/**', 'tests/integration/**', 'supabase/**'];

export default defineConfig({
  resolve: {
    alias: [{ find: /^@\//, replacement: src }],
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'domain',
          environment: 'node',
          include: ['src/**/*.test.ts', 'scripts/db-target-guard.test.ts'],
          exclude: EXCLUDE,
          testTimeout: 15000,
        },
      },
      {
        extends: true,
        test: {
          name: 'ui',
          environment: 'jsdom',
          include: ['src/**/*.test.tsx', 'app/**/*.test.tsx'],
          exclude: EXCLUDE,
          setupFiles: ['./vitest.setup.ui.ts'],
          testTimeout: 15000,
        },
      },
    ],
  },
});
