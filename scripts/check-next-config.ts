// Next.js config and public-env check (task 3.2; Req 1.9, 1.12, 1.14).
// Run: node scripts/check-next-config.ts [--selftest]
//
// Fails when:
//   1. next.config.* sets `output` to "export", found either in the source text (comments
//      stripped, any quoting or whitespace) or in the resolved config;
//   2. the resolved config has a catch-all rewrite (e.g. `/:path*`, `/(.*)`) whose destination
//      is a fixed internal page (an SPA-style entry page such as `/` or `/index.html`);
//   3. a NEXT_PUBLIC_* name in .env.example, next.config.*, proxy.ts, app/** or src/** contains
//      SECRET, SERVICE, PRIVATE (covers SERVICE_ROLE and KEY_SECRET), or KEY other than
//      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and NEXT_PUBLIC_TURNSTILE_SITE_KEY.
//
// The resolved config is loaded with Next.js's own loader for next.config.ts
// (`transpileConfig`) plus `normalizeConfig` (invokes a config function for the build phase).
// Next's full `loadConfig` is deliberately not used: it calls `loadEnvConfig`, which reads
// .env.local. This script never reads .env.local or any .env* file other than .env.example,
// and prints variable names only, never values.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const CONFIG_FILES = ['next.config.js', 'next.config.mjs', 'next.config.cjs', 'next.config.ts', 'next.config.mts'];
const PHASE_PRODUCTION_BUILD = 'phase-production-build';
const ALLOWED_KEY_NAMES = new Set(['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_TURNSTILE_SITE_KEY']);
const FORBIDDEN_PARTS = ['SECRET', 'SERVICE', 'PRIVATE', 'SERVICE_ROLE', 'KEY_SECRET'];
const SOURCE_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const SCAN_DIRS = ['app', 'src'];
const SKIP_DIRS = new Set(['node_modules', '.next', 'dist']);

// ---------- 1. output: "export" in the source text ----------

/** Replaces // and /* *\/ comments with spaces (newlines kept); string and template contents are kept. */
export function stripComments(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    const n = src[i + 1];
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') {
        out += ' ';
        i++;
      }
    } else if (c === '/' && n === '*') {
      out += '  ';
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < src.length) {
        out += '  ';
        i += 2;
      }
    } else if (c === "'" || c === '"' || c === '`') {
      out += c;
      i++;
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\\' && i + 1 < src.length) {
          out += src.slice(i, i + 2);
          i += 2;
        } else {
          out += src[i];
          i++;
        }
      }
      if (i < src.length) {
        out += c;
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const Q = '[\'"`]';
const OUTPUT_KEY = `(?:\\boutput\\b|${Q}output${Q}|\\[\\s*${Q}output${Q}\\s*\\])`;
const EXPORT_VALUE = `${Q}export${Q}`;
const OUTPUT_PATTERNS = [
  new RegExp(`${OUTPUT_KEY}\\s*:\\s*${EXPORT_VALUE}`), // { output: 'export' }, { "output" : "export" }
  new RegExp(`(?:\\.\\s*output\\b|\\[\\s*${Q}output${Q}\\s*\\])\\s*=(?!=)\\s*${EXPORT_VALUE}`), // cfg.output = 'export'
];

export function findStaticOutputExport(src: string): boolean {
  const code = stripComments(src);
  return OUTPUT_PATTERNS.some((p) => p.test(code));
}

// ---------- 2. catch-all rewrites to an entry page ----------

/** True when a rewrite source matches every path (one top-level wildcard segment). */
export function isCatchAllSource(source: string): boolean {
  let s = source.trim();
  if (!s.startsWith('/')) return false;
  s = s.slice(1).replace(/\/+$/, '');
  if (/^:\w+[*+]$/.test(s)) return true; // /:path*  /:path+
  const param = /^:\w+\((.*)\)[*+?]?$/.exec(s); // /:path((?!api).*)
  if (param) return /\.[*+]/.test(param[1] as string);
  const group = /^\((.*)\)[*+?]?$/.exec(s); // /(.*)  /((?!_next/).*)
  if (group) return /\.[*+]/.test(group[1] as string);
  return false;
}

/** True when a destination is a fixed internal page (no path parameter), e.g. `/`, `/index.html`. */
export function isEntryPageDestination(destination: string): boolean {
  const d = destination.trim();
  if (!d.startsWith('/') || d.startsWith('//')) return false; // external proxy targets are not entry pages
  const path = d.split(/[?#]/)[0] as string;
  return !/:\w/.test(path) && !/[(*]/.test(path);
}

interface RewriteLike {
  source: string;
  destination: string;
}

function asRewriteList(value: unknown): RewriteLike[] {
  const out: RewriteLike[] = [];
  const push = (list: unknown): void => {
    if (!Array.isArray(list)) return;
    for (const r of list as unknown[]) {
      if (typeof r !== 'object' || r === null) continue;
      const { source, destination } = r as { source?: unknown; destination?: unknown };
      if (typeof source === 'string' && typeof destination === 'string') out.push({ source, destination });
    }
  };
  if (Array.isArray(value)) push(value);
  else if (typeof value === 'object' && value !== null) {
    const v = value as { beforeFiles?: unknown; afterFiles?: unknown; fallback?: unknown };
    push(v.beforeFiles);
    push(v.afterFiles);
    push(v.fallback);
  }
  return out;
}

export async function findCatchAllRewrites(rewrites: unknown): Promise<string[]> {
  if (rewrites === undefined || rewrites === null) return [];
  const resolved: unknown = typeof rewrites === 'function' ? await (rewrites as () => unknown)() : rewrites;
  return asRewriteList(resolved)
    .filter((r) => isCatchAllSource(r.source) && isEntryPageDestination(r.destination))
    .map((r) => `catch-all rewrite "${r.source}" -> "${r.destination}" (SPA fallback breaks direct navigation semantics; Req 1.14).`);
}

// ---------- 3. secret-looking NEXT_PUBLIC_* names ----------

export function publicNameProblem(name: string): string | null {
  for (const part of FORBIDDEN_PARTS) {
    if (name.includes(part)) return `contains "${part}"`;
  }
  if (name.includes('KEY') && !ALLOWED_KEY_NAMES.has(name)) {
    return `contains "KEY" (only ${[...ALLOWED_KEY_NAMES].join(', ')} may)`;
  }
  return null;
}

function isEnvFileName(name: string): boolean {
  return name.startsWith('.env');
}

function walk(dir: string, files: string[]): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) || isEnvFileName(name)) continue; // never read .env* below the root
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, files);
    else if (SOURCE_EXT.has(extname(name))) files.push(full);
  }
}

/** Files scanned for NEXT_PUBLIC_* names. .env.example is the only .env* file ever read. */
export function publicEnvScanFiles(root: string): string[] {
  const files: string[] = [];
  for (const f of ['.env.example', ...CONFIG_FILES, 'proxy.ts', 'proxy.js']) {
    if (existsSync(join(root, f))) files.push(join(root, f));
  }
  for (const d of SCAN_DIRS) walk(join(root, d), files);
  return files;
}

export function findSecretLookingPublicNames(root: string): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const file of publicEnvScanFiles(root)) {
    const text = readFileSync(file, 'utf8');
    const rel = relative(root, file).split(sep).join('/');
    for (const m of text.matchAll(/\bNEXT_PUBLIC_[A-Z0-9_]+/g)) {
      const name = m[0];
      const problem = publicNameProblem(name);
      const key = `${rel}:${name}`;
      if (problem !== null && !seen.has(key)) {
        seen.add(key);
        errors.push(`${rel}: public variable name ${name} looks secret (${problem}); server-only secrets never use NEXT_PUBLIC_.`);
      }
    }
  }
  return errors;
}

// ---------- resolved config ----------

interface NextInternals {
  transpileConfig: (args: { nextConfigPath: string; dir: string }) => Promise<unknown>;
  normalizeConfig: (phase: string, config: unknown) => Promise<unknown>;
}

function nextInternals(): NextInternals {
  const require = createRequire(import.meta.url);
  const transpile = require('next/dist/build/next-config-ts/transpile-config.js') as Pick<NextInternals, 'transpileConfig'>;
  const shared = require('next/dist/server/config-shared.js') as Pick<NextInternals, 'normalizeConfig'>;
  return { transpileConfig: transpile.transpileConfig, normalizeConfig: shared.normalizeConfig };
}

function unwrapDefault(mod: unknown): unknown {
  if (typeof mod === 'object' && mod !== null && 'default' in mod) return (mod as { default: unknown }).default;
  return mod;
}

export async function loadResolvedConfig(root: string, file: string): Promise<Record<string, unknown>> {
  const internals = nextInternals();
  const path = join(root, file);
  const mod = file.endsWith('.ts') || file.endsWith('.mts')
    ? await internals.transpileConfig({ nextConfigPath: path, dir: root })
    : await import(pathToFileURL(path).href);
  const config = await internals.normalizeConfig(PHASE_PRODUCTION_BUILD, unwrapDefault(mod));
  if (typeof config !== 'object' || config === null) throw new Error(`${file} does not export a config object.`);
  return config as Record<string, unknown>;
}

// ---------- main check ----------

export async function checkNextConfig(root: string): Promise<string[]> {
  const errors: string[] = [];
  const present = CONFIG_FILES.filter((f) => existsSync(join(root, f)));
  if (present.length === 0) errors.push('no next.config.* file found (expected next.config.ts).');
  if (present.length > 1) errors.push(`more than one Next.js config file: ${present.join(', ')}.`);
  for (const file of present) {
    if (findStaticOutputExport(readFileSync(join(root, file), 'utf8'))) {
      errors.push(`${file}: sets output to "export" (static export is not allowed; Req 1.9, 1.12).`);
    }
    let config: Record<string, unknown>;
    try {
      config = await loadResolvedConfig(root, file);
    } catch (e) {
      errors.push(`${file}: could not load the resolved config (${e instanceof Error ? e.message : String(e)}).`);
      continue;
    }
    if (config.output === 'export') {
      errors.push(`${file}: resolved config has output "export" (static export is not allowed; Req 1.9, 1.12).`);
    }
    try {
      for (const e of await findCatchAllRewrites(config.rewrites)) errors.push(`${file}: ${e}`);
    } catch (e) {
      errors.push(`${file}: rewrites() threw (${e instanceof Error ? e.message : String(e)}).`);
    }
  }
  errors.push(...findSecretLookingPublicNames(root));
  return errors;
}

// ---------- selftest ----------

async function selftest(): Promise<number> {
  const root = mkdtempSync(join(tmpdir(), 'tt-nextcfg-'));
  let failures = 0;
  const report = (label: string, ok: boolean, detail: string): void => {
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'} selftest ${label}${detail ? `: ${detail}` : ''}`);
  };
  const fixture = (name: string, files: Record<string, string>): string => {
    const d = join(root, name);
    for (const [rel, content] of Object.entries(files)) {
      const full = join(d, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content);
    }
    return d;
  };
  const okConfig = [
    "import type { NextConfig } from 'next';",
    '// No `output: "export"` here; this comment must not trip the check.',
    '/* output: \'export\' */',
    'const nextConfig: NextConfig = { reactStrictMode: true, poweredByHeader: false };',
    'export default nextConfig;',
    '',
  ].join('\n');
  const okEnv = [
    'NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=placeholder',
    'NEXT_PUBLIC_SITE_URL=http://localhost:3000',
    '# NEXT_PUBLIC_TURNSTILE_SITE_KEY later',
    '',
  ].join('\n');
  const withConfig = (body: string): string => `const nextConfig = ${body};\nexport default nextConfig;\n`;

  const cases: Array<[string, Record<string, string>, boolean]> = [
    ['valid config and env', { 'next.config.ts': okConfig, '.env.example': okEnv, 'src/config/env.ts': 'process.env.NEXT_PUBLIC_SITE_URL;\n' }, true],
    ['output "export" (double quotes)', { 'next.config.ts': withConfig('{ output: "export" }') }, false],
    ["output 'export' (single quotes, spacing)", { 'next.config.ts': withConfig("{ output :   'export' }") }, false],
    ['output `export` (template, quoted key)', { 'next.config.ts': withConfig('{ "output": `export` }') }, false],
    ['output assigned later', { 'next.config.ts': "const c: Record<string, string> = {};\nc.output = 'export';\nexport default c;\n" }, false],
    ['output via variable (resolved only)', { 'next.config.ts': "const mode = ['ex', 'port'].join('');\nexport default { output: mode };\n" }, false],
    ['config function returning export', { 'next.config.ts': "export default (phase: string) => ({ output: phase ? 'export' : undefined });\n" }, false],
    ['output standalone allowed', { 'next.config.ts': withConfig("{ output: 'standalone' }") }, true],
    ['catch-all rewrite to /index.html', { 'next.config.ts': withConfig("{ async rewrites() { return [{ source: '/:path*', destination: '/index.html' }]; } }") }, false],
    ['catch-all regex rewrite to /', { 'next.config.ts': withConfig("{ async rewrites() { return { beforeFiles: [], afterFiles: [], fallback: [{ source: '/((?!_next/).*)', destination: '/' }] }; } }") }, false],
    ['scoped rewrite allowed', { 'next.config.ts': withConfig("{ async rewrites() { return [{ source: '/docs/:path*', destination: '/help/:path*' }, { source: '/:path*', destination: 'https://example.test/:path*' }]; } }") }, true],
    ['NEXT_PUBLIC_*SECRET in .env.example', { 'next.config.ts': okConfig, '.env.example': 'NEXT_PUBLIC_TURNSTILE_SECRET=x\n' }, false],
    ['NEXT_PUBLIC_*SERVICE_ROLE_KEY in src/config', { 'next.config.ts': okConfig, 'src/config/env.ts': 'process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY;\n' }, false],
    ['NEXT_PUBLIC_*PRIVATE in next.config.ts', { 'next.config.ts': `${okConfig}// NEXT_PUBLIC_PRIVATE_TOKEN\n` }, false],
    ['NEXT_PUBLIC_*KEY_SECRET in app/', { 'next.config.ts': okConfig, 'app/page.tsx': 'const k = process.env.NEXT_PUBLIC_API_KEY_SECRET;\n' }, false],
    ['NEXT_PUBLIC_*KEY not allowlisted', { 'next.config.ts': okConfig, '.env.example': 'NEXT_PUBLIC_GEMINI_API_KEY=x\n' }, false],
    ['.env.local is never read', { 'next.config.ts': okConfig, '.env.local': 'NEXT_PUBLIC_SECRET=x\n', 'src/.env.local': 'NEXT_PUBLIC_SECRET=x\n' }, true],
    ['missing config', { '.env.example': okEnv }, false],
  ];
  for (const [label, files, shouldPass] of cases) {
    const dir = fixture(label.replace(/[^A-Za-z0-9]+/g, '-'), files);
    const errs = await checkNextConfig(dir);
    report(label, (errs.length === 0) === shouldPass, `${errs.length === 0 ? 'accepted' : 'rejected'}${errs[0] ? ` (${errs[0]})` : ''}`);
  }

  // Unit cases for the pure helpers.
  const sources: Array<[string, boolean]> = [
    ['/:path*', true], ['/:slug+', true], ['/(.*)', true], ['/((?!_expo/|assets/|.*\\.[A-Za-z0-9]+$).*)', true],
    ['/:path((?!api).*)', true], ['/:path*/', true], ['/docs/:path*', false], ['/:slug', false], ['/', false],
  ];
  for (const [s, expected] of sources) report(`isCatchAllSource ${s}`, isCatchAllSource(s) === expected, String(expected));
  const dests: Array<[string, boolean]> = [
    ['/', true], ['/index.html', true], ['/app?x=1', true], ['/:path*', false], ['https://x.test/', false], ['//x.test', false],
  ];
  for (const [d, expected] of dests) report(`isEntryPageDestination ${d}`, isEntryPageDestination(d) === expected, String(expected));
  report('stripComments keeps strings', stripComments("const u = 'http://a//b'; // c\n").includes("'http://a//b'"), '');

  rmSync(root, { recursive: true, force: true });
  return failures === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  if (process.argv.includes('--selftest')) {
    process.exit(await selftest());
  }
  const root = resolve(import.meta.dirname, '..');
  const errors = await checkNextConfig(root);
  if (errors.length > 0) {
    for (const e of errors) console.error(`check-next-config: ${e}`);
    process.exit(1);
  }
  console.log('check-next-config: OK (no output "export", no catch-all entry-page rewrite, no secret-looking NEXT_PUBLIC_* name)');
}
