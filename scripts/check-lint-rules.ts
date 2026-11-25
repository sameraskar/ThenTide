// Proves the ESLint boundary rules fire (task 3.9, Req 1.5, 1.6).
// Run: node scripts/check-lint-rules.ts
// Lints in-memory fixture files through the real eslint.config.mjs with ESLint's Node API.
// Each "bad" fixture under src/domain/, src/config/ or src/theme/tokens.ts must report the expected
// rule; the clean fixtures and the same imports outside the boundary must report no error.
import { ESLint } from 'eslint';
import { resolve } from 'node:path';

interface Case {
  label: string;
  filePath: string;
  code: string;
  /** Rule that must report an error, or null when the fixture must have no errors at all. */
  expectRule: 'no-restricted-imports' | 'no-restricted-globals' | null;
}

const IMPORTS = 'no-restricted-imports';
const GLOBALS = 'no-restricted-globals';
const DOMAIN = 'src/domain/__lint_fixture__/fixture.ts';
const CONFIG = 'src/config/__lint_fixture__.ts';

export const CASES: readonly Case[] = [
  { label: 'domain imports react', filePath: DOMAIN, code: "import { useState } from 'react';\nexport const v = useState;\n", expectRule: IMPORTS },
  { label: 'domain imports react type', filePath: DOMAIN, code: "import type { ReactNode } from 'react';\nexport type V = ReactNode;\n", expectRule: IMPORTS },
  { label: 'domain imports react/jsx-runtime', filePath: DOMAIN, code: "import { jsx } from 'react/jsx-runtime';\nexport const v = jsx;\n", expectRule: IMPORTS },
  { label: 'domain imports react-dom', filePath: DOMAIN, code: "import { createPortal } from 'react-dom';\nexport const v = createPortal;\n", expectRule: IMPORTS },
  { label: 'domain imports next', filePath: DOMAIN, code: "import type { NextConfig } from 'next';\nexport type V = NextConfig;\n", expectRule: IMPORTS },
  { label: 'domain imports next/navigation', filePath: DOMAIN, code: "import { useRouter } from 'next/navigation';\nexport const v = useRouter;\n", expectRule: IMPORTS },
  { label: 'domain imports @supabase/supabase-js', filePath: DOMAIN, code: "import { createClient } from '@supabase/supabase-js';\nexport const v = createClient;\n", expectRule: IMPORTS },
  { label: 'domain imports @supabase/ssr', filePath: DOMAIN, code: "import { createBrowserClient } from '@supabase/ssr';\nexport const v = createBrowserClient;\n", expectRule: IMPORTS },
  { label: 'domain imports server-only', filePath: DOMAIN, code: "import 'server-only';\nexport const v = 1;\n", expectRule: IMPORTS },
  { label: 'domain imports relative lib', filePath: DOMAIN, code: "import { x } from '../../lib/supabase/client';\nexport const v = x;\n", expectRule: IMPORTS },
  { label: 'domain imports relative components', filePath: DOMAIN, code: "import { x } from '../../components/ui/Button';\nexport const v = x;\n", expectRule: IMPORTS },
  { label: 'domain imports relative features', filePath: DOMAIN, code: "import { x } from '../../features/auth/routeAccess';\nexport const v = x;\n", expectRule: IMPORTS },
  { label: 'domain imports relative app', filePath: DOMAIN, code: "import x from '../../../app/page';\nexport const v = x;\n", expectRule: IMPORTS },
  { label: 'domain imports @/lib alias', filePath: DOMAIN, code: "import { x } from '@/lib/supabase/client';\nexport const v = x;\n", expectRule: IMPORTS },
  { label: 'domain uses window', filePath: DOMAIN, code: 'export const w = window.innerWidth;\n', expectRule: GLOBALS },
  { label: 'domain uses document', filePath: DOMAIN, code: 'export const t = document.title;\n', expectRule: GLOBALS },
  { label: 'domain uses localStorage', filePath: DOMAIN, code: "export const s = localStorage.getItem('k');\n", expectRule: GLOBALS },
  { label: 'domain uses sessionStorage', filePath: DOMAIN, code: "export const s = sessionStorage.getItem('k');\n", expectRule: GLOBALS },
  { label: 'domain uses navigator', filePath: DOMAIN, code: 'export const l = navigator.language;\n', expectRule: GLOBALS },
  { label: 'domain uses location', filePath: DOMAIN, code: 'export const h = location.href;\n', expectRule: GLOBALS },
  { label: 'config imports react', filePath: CONFIG, code: "import { useState } from 'react';\nexport const v = useState;\n", expectRule: IMPORTS },
  { label: 'config imports next/headers', filePath: CONFIG, code: "import { cookies } from 'next/headers';\nexport const v = cookies;\n", expectRule: IMPORTS },
  { label: 'config imports @supabase/supabase-js', filePath: CONFIG, code: "import { createClient } from '@supabase/supabase-js';\nexport const v = createClient;\n", expectRule: IMPORTS },
  { label: 'config uses window', filePath: CONFIG, code: 'export const w = window.innerWidth;\n', expectRule: GLOBALS },
  { label: 'config uses document', filePath: CONFIG, code: 'export const t = document.title;\n', expectRule: GLOBALS },
  { label: 'config uses localStorage', filePath: CONFIG, code: "export const s = localStorage.getItem('k');\n", expectRule: GLOBALS },
  { label: 'theme tokens imports react', filePath: 'src/theme/tokens.ts', code: "import { useState } from 'react';\nexport const v = useState;\n", expectRule: IMPORTS },
  {
    label: 'clean domain file passes',
    filePath: DOMAIN,
    code: "import { breakpointFor } from '../../theme/breakpoints';\n\nexport function isWide(width: number): boolean {\n  return breakpointFor(width) === 'lg';\n}\n",
    expectRule: null,
  },
  {
    label: 'clean config file passes',
    filePath: CONFIG,
    code: "export function readFlag(source: Record<string, string | undefined>): boolean {\n  return source['FLAG'] === 'true';\n}\n",
    expectRule: null,
  },
  // Scope controls: the same code outside the boundary must not be rejected by the boundary rules.
  { label: 'react import allowed in src/components', filePath: 'src/components/__lint_fixture__.tsx', code: "import { useState } from 'react';\nexport const v = useState;\n", expectRule: null },
  { label: 'window allowed in src/hooks', filePath: 'src/hooks/__lint_fixture__.ts', code: 'export const w = (): number => window.innerWidth;\n', expectRule: null },
  // Icon family (task 3.7): lucide-react only through src/components/ui/Icon.tsx.
  { label: 'components import lucide-react', filePath: 'src/components/__lint_fixture__.tsx', code: "import { Lock } from 'lucide-react';\nexport const v = Lock;\n", expectRule: IMPORTS },
  { label: 'app imports lucide-react', filePath: 'app/__lint_fixture__.tsx', code: "import { Lock } from 'lucide-react';\nexport const v = Lock;\n", expectRule: IMPORTS },
  { label: 'Icon.tsx may import lucide-react', filePath: 'src/components/ui/Icon.tsx', code: "import { Lock } from 'lucide-react';\nexport const v = Lock;\n", expectRule: null },
];

export async function runChecks(cwd: string): Promise<number> {
  const eslint = new ESLint({ cwd, overrideConfigFile: resolve(cwd, 'eslint.config.mjs') });
  let failures = 0;
  for (const c of CASES) {
    const [result] = await eslint.lintText(c.code, { filePath: resolve(cwd, c.filePath), warnIgnored: true });
    const errors = (result?.messages ?? []).filter((m) => m.severity === 2);
    const ignored = (result?.messages ?? []).some((m) => m.message.includes('ignored'));
    let ok: boolean;
    if (ignored) ok = false;
    else if (c.expectRule === null) ok = errors.length === 0;
    else ok = errors.some((m) => m.ruleId === c.expectRule);
    if (!ok) failures++;
    const detail = errors.length > 0 ? errors.map((m) => `${m.ruleId ?? 'parse'}: ${m.message}`).join(' | ') : ignored ? 'file is ignored' : 'no errors';
    console.log(`${ok ? 'PASS' : 'FAIL'} ${c.label} (want ${c.expectRule ?? 'no errors'}; got ${detail})`);
  }
  console.log(`check-lint-rules: ${CASES.length - failures} passed, ${failures} failed`);
  return failures === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  process.exit(await runChecks(process.cwd()));
}
