// Fails when the product name or tagline literal appears under app/ or src/
// outside src/config/brand.ts and *.test.ts(x) files (Req 1.7). Case-sensitive.
// Usage: node scripts/check-brand-literals.ts [--selftest]
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const LITERALS = ['ThenTide', 'What we thought. What happened. What remains.'];
const SCAN_DIRS = ['app', 'src'];
const IGNORED_DIRS = new Set(['node_modules', 'dist']);
const ALLOWED_FILE = ['src', 'config', 'brand.ts'].join('/');

export type Violation = { file: string; line: number; literal: string };

function* walk(dir: string): Generator<string> {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!IGNORED_DIRS.has(e.name)) yield* walk(join(dir, e.name));
    } else if (/\.(ts|tsx)$/.test(e.name)) {
      yield join(dir, e.name);
    }
  }
}

export function findViolations(root: string): Violation[] {
  const out: Violation[] = [];
  for (const d of SCAN_DIRS) {
    for (const file of walk(join(root, d))) {
      const rel = relative(root, file).split(sep).join('/');
      if (rel === ALLOWED_FILE || /\.test\.(ts|tsx)$/.test(rel)) continue;
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .forEach((text, i) => {
          for (const literal of LITERALS) {
            if (text.includes(literal)) out.push({ file: rel, line: i + 1, literal });
          }
        });
    }
  }
  return out;
}

function write(root: string, rel: string, content: string) {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
}

function selftest(): boolean {
  const tmp = mkdtempSync(join(tmpdir(), 'brand-selftest-'));
  try {
    write(tmp, 'src/config/brand.ts', `export const n = '${LITERALS[0]}';\n`);
    write(tmp, 'src/a.test.ts', `const n = '${LITERALS[0]}';\n`);
    write(tmp, 'node_modules/x/index.ts', `const n = '${LITERALS[0]}';\n`);
    write(tmp, 'app/ok.tsx', `const n = 'thentide';\n`); // case-sensitive: lower case passes
    const clean = findViolations(tmp);
    write(tmp, 'app/bad.tsx', `const n = '${LITERALS[0]}';\n`);
    write(tmp, 'src/features/bad2.ts', `const t = '${LITERALS[1]}';\n`);
    const dirty = findViolations(tmp);
    const ok = clean.length === 0 && dirty.length === 2;
    console.log(`selftest clean=${clean.length} (want 0), planted=${dirty.length} (want 2): ${ok ? 'PASS' : 'FAIL'}`);
    return ok;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--selftest')) {
    process.exit(selftest() ? 0 : 1);
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const violations = findViolations(root);
  for (const v of violations) console.error(`${v.file}:${v.line} contains brand literal "${v.literal}"`);
  console.log(violations.length === 0 ? 'check-brand-literals: OK' : `check-brand-literals: ${violations.length} violation(s)`);
  process.exit(violations.length === 0 ? 0 : 1);
}
