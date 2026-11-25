// Runs every top-level scripts/*.ts that supports --selftest (task 3.9).
// Run: node scripts/run-selftests.ts
// Discovery is by source text (`'--selftest'` passed to an `includes(...)` check), so scripts added
// or removed by other tasks are picked up without editing this file. Exits 1 if any selftest fails
// or if no script is found.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SELFTEST_FLAG = /includes\(\s*['"]--selftest['"]\s*\)/;

export function findSelftestScripts(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && f !== 'run-selftests.ts')
    .filter((f) => SELFTEST_FLAG.test(readFileSync(join(dir, f), 'utf8')))
    .sort();
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const dir = resolve(import.meta.dirname);
  const scripts = findSelftestScripts(dir);
  if (scripts.length === 0) {
    console.error('run-selftests: no script with --selftest found');
    process.exit(1);
  }
  const failed: string[] = [];
  for (const s of scripts) {
    console.log(`\n=== ${s} --selftest`);
    const r = spawnSync(process.execPath, [join(dir, s), '--selftest'], { stdio: 'inherit', cwd: process.cwd() });
    if (r.status !== 0) failed.push(`${s} (exit ${r.status ?? r.signal ?? 'unknown'})`);
  }
  console.log(`\nrun-selftests: ${scripts.length - failed.length}/${scripts.length} passed`);
  if (failed.length > 0) {
    console.error(`run-selftests: failed: ${failed.join(', ')}`);
    process.exit(1);
  }
}
