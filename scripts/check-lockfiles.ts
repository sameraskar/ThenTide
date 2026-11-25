// Lockfile and exact-version policy check (task 3.2).
// Run: node scripts/check-lockfiles.ts [--selftest]
// Fails when package-lock.json or yarn.lock exists, pnpm-lock.yaml is missing,
// or any dependency range in package.json is not an exact version.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function checkLockfiles(dir: string): string[] {
  const errors: string[] = [];
  for (const forbidden of ['package-lock.json', 'yarn.lock']) {
    if (existsSync(join(dir, forbidden))) errors.push(`${forbidden} must not exist (pnpm only).`);
  }
  if (!existsSync(join(dir, 'pnpm-lock.yaml'))) errors.push('pnpm-lock.yaml is missing.');

  const pkgPath = join(dir, 'package.json');
  if (!existsSync(pkgPath)) {
    errors.push('package.json is missing.');
    return errors;
  }
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
  } catch {
    errors.push('package.json is not valid JSON.');
    return errors;
  }
  for (const field of DEP_FIELDS) {
    const deps = pkg[field];
    if (deps === undefined) continue;
    if (typeof deps !== 'object' || deps === null) {
      errors.push(`${field} must be an object.`);
      continue;
    }
    for (const [name, range] of Object.entries(deps as Record<string, unknown>)) {
      if (typeof range !== 'string' || !EXACT.test(range)) {
        errors.push(`${field}.${name} uses non-exact version "${String(range)}"; pin an exact version.`);
      }
    }
  }
  return errors;
}

function selftest(): number {
  const root = mkdtempSync(join(tmpdir(), 'tt-lock-'));
  let failures = 0;
  const make = (name: string, pkg: object, files: string[]): string => {
    const d = join(root, name);
    mkdirSync(d);
    writeFileSync(join(d, 'package.json'), JSON.stringify(pkg));
    for (const f of files) writeFileSync(join(d, f), '');
    return d;
  };
  const good = { dependencies: { a: '1.2.3' }, devDependencies: { b: '0.0.1-beta.1' }, engines: { node: '^22.0.0' } };
  const cases: Array<[string, string, boolean]> = [
    ['valid', make('ok', good, ['pnpm-lock.yaml']), true],
    ['caret', make('caret', { dependencies: { a: '^1.2.3' } }, ['pnpm-lock.yaml']), false],
    ['tilde', make('tilde', { devDependencies: { a: '~1.2.3' } }, ['pnpm-lock.yaml']), false],
    ['star', make('star', { optionalDependencies: { a: '*' } }, ['pnpm-lock.yaml']), false],
    ['x-range', make('x', { peerDependencies: { a: '1.x' } }, ['pnpm-lock.yaml']), false],
    ['gt', make('gt', { dependencies: { a: '>1.0.0' } }, ['pnpm-lock.yaml']), false],
    ['lt', make('lt', { dependencies: { a: '<2.0.0' } }, ['pnpm-lock.yaml']), false],
    ['latest', make('latest', { dependencies: { a: 'latest' } }, ['pnpm-lock.yaml']), false],
    ['tag', make('tag', { dependencies: { a: 'next' } }, ['pnpm-lock.yaml']), false],
    ['package-lock', make('pl', good, ['pnpm-lock.yaml', 'package-lock.json']), false],
    ['yarn-lock', make('yl', good, ['pnpm-lock.yaml', 'yarn.lock']), false],
    ['no-pnpm-lock', make('np', good, []), false],
  ];
  for (const [label, dir, shouldPass] of cases) {
    const errs = checkLockfiles(dir);
    const ok = (errs.length === 0) === shouldPass;
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'} selftest ${label}: ${errs.length === 0 ? 'accepted' : 'rejected'}${errs[0] ? ` (${errs[0]})` : ''}`);
  }
  rmSync(root, { recursive: true, force: true });
  return failures === 0 ? 0 : 1;
}

if (process.argv.includes('--selftest')) {
  process.exit(selftest());
}
if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const errors = checkLockfiles(process.cwd());
  if (errors.length > 0) {
    for (const e of errors) console.error(`check-lockfiles: ${e}`);
    process.exit(1);
  }
  console.log('check-lockfiles: OK');
}
