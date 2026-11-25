// ESLint 9 flat config (task 3.9, Req 1.5, 1.6).
// eslint-config-next 16 ships native flat configs: `core-web-vitals` (React, hooks, import,
// jsx-a11y, @next/next) and `typescript` (typescript-eslint 8 `recommended`). No FlatCompat.
// Boundary rules keep framework-independent modules free of React, Next.js, Supabase and DOM
// globals so a future native client can reuse them. `scripts/check-lint-rules.ts` proves they fire.
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

/** Files that must stay framework-independent (design "Module boundaries"). */
const BOUNDARY_FILES = ['src/domain/**/*.{ts,tsx,mts}', 'src/config/**/*.{ts,tsx,mts}', 'src/theme/tokens.ts'];

const BOUNDARY_MESSAGE = 'src/domain, src/config and src/theme/tokens.ts are framework-independent (design "Module boundaries").';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    '.next/**',
    'out/**',
    'dist/**',
    'coverage/**',
    'test-results/**',
    'playwright-report/**',
    'blob-report/**',
    'docs/**',
    'next-env.d.ts',
    // Deno edge function code; linted by Deno, not by this Next.js config.
    'supabase/functions/**',
  ]),
  {
    name: 'thentide/typescript',
    files: ['**/*.{ts,tsx,mts,cts}'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    name: 'thentide/react-rules',
    rules: {
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/purity': 'warn',
      'react/no-unescaped-entities': 'warn',
    },
  },
  {
    // One icon family through one wrapper (task 3.7, Req 18.9). Listed before `thentide/boundaries` so the
    // boundary rule (which forbids React and therefore lucide-react anyway) still wins for boundary files.
    name: 'thentide/icons',
    files: ['**/*.{ts,tsx,mts,cts,js,jsx,mjs}'],
    ignores: ['src/components/ui/Icon.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'lucide-react', message: 'Import icons through src/components/ui/Icon.tsx (the only lucide-react importer).' }],
          patterns: [{ group: ['lucide-react/*'], message: 'Import icons through src/components/ui/Icon.tsx (the only lucide-react importer).' }],
        },
      ],
    },
  },
  {
    name: 'thentide/boundaries',
    files: BOUNDARY_FILES,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'react', message: BOUNDARY_MESSAGE },
            { name: 'react-dom', message: BOUNDARY_MESSAGE },
            { name: 'next', message: BOUNDARY_MESSAGE },
            { name: 'server-only', message: BOUNDARY_MESSAGE },
          ],
          patterns: [
            { group: ['react/*', 'react-dom/*', 'next/*', '@supabase/*'], message: BOUNDARY_MESSAGE },
            {
              regex: '^(?:\\.\\.?/)+(?:src/)?(?:features|components|lib|hooks)(?:/|$)',
              message: `${BOUNDARY_MESSAGE} Do not import UI, feature or data-layer modules.`,
            },
            { regex: '^(?:\\.\\./)+app(?:/|$)', message: `${BOUNDARY_MESSAGE} Do not import route modules.` },
            {
              regex: '^@/(?:features|components|lib|hooks)(?:/|$)',
              message: `${BOUNDARY_MESSAGE} Do not import UI, feature or data-layer modules.`,
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'location'].map((name) => ({
          name,
          message: `${BOUNDARY_MESSAGE} DOM global \`${name}\` is not allowed.`,
        })),
      ],
    },
  },
]);
