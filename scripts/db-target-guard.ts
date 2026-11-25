// Hosted-Supabase LOCAL PREFLIGHT and validation (task 5.1, simplified 2026-11-18; Req 23.50, 24.11-24.13).
//
// What this is: pure local checks on repository files and on values the caller types in. It performs no
// network access, no database access, no MCP call, no CLI call, reads no secrets, and writes no file.
// What this is NOT: an authorization system. The Supabase MCP connection is the only route to the hosted
// project, and every migration needs the owner's explicit approval in the conversation immediately before
// it is applied with the MCP `apply_migration` tool. Exit code 0 here never means "approved".
//
//   node scripts/db-target-guard.ts --mode migrations
//       Naming, contiguous numbering and header comments of supabase/migrations/*.sql.
//   node scripts/db-target-guard.ts --mode hosted-read --project-id REF [--target URL]
//       The project id (the id used in MCP calls) must equal the project declared in supabase/hosted-project.json.
//   node scripts/db-target-guard.ts --mode preflight --project-id REF --migration NNNN_name.sql [--target URL]
//       hosted-read checks + migration lint + a review summary (sha256, destructive and review findings).
//   node scripts/db-target-guard.ts --mode test-target --target URL
//       Automated DB tests never run against a hosted project (Req 23.50): refuses every hosted target.
//   node scripts/db-target-guard.ts --mode sha256 --file PATH
//       Prints the sha256 of the line-ending-normalised file (identification only, not an approval).
//   node scripts/db-target-guard.ts --selftest
//
// Identity: supabase/hosted-project.json (committed) is the declared project. --project-id is REQUIRED and is
// only a typed value: the guard cannot see which project MCP is really using, so compare it by hand with the
// read-only MCP `list_projects` result. supabase/.temp/project-ref (CLI link metadata) is an optional extra
// cross-check; when the file is absent it is skipped and a note is printed. --target / NEXT_PUBLIC_SUPABASE_URL
// (process env only) is another optional cross-check.
// The destructive/review scans are regex heuristics, not a SQL parser, and do not catch every dangerous statement.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export type TargetKind = 'local' | 'hosted' | 'invalid';
export interface ClassifiedTarget {
  kind: TargetKind;
  host: string;
  ref: string | null;
  reason: string;
}

const REF = /^[a-z]{20}$/;
const HOSTED_DIRECT = /^(?:db\.)?([a-z]{20})\.supabase\.(?:co|in|red)$/;
const HOSTED_POOLER = /^[a-z0-9-]+\.pooler\.supabase\.com$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function classifyTarget(input: string): ClassifiedTarget {
  const raw = input.trim();
  if (raw === '') return { kind: 'invalid', host: '', ref: null, reason: 'empty target' };
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `//${raw}`, 'postgresql://placeholder');
  } catch {
    return { kind: 'invalid', host: '', ref: null, reason: 'unparseable target' };
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === '' || host === 'placeholder') return { kind: 'invalid', host, ref: null, reason: 'no host' };
  if (LOCAL_HOSTS.has(host)) return { kind: 'local', host, ref: null, reason: 'loopback host' };
  const direct = HOSTED_DIRECT.exec(host);
  if (direct) return { kind: 'hosted', host, ref: direct[1] ?? null, reason: 'Supabase hosted host' };
  if (HOSTED_POOLER.test(host)) {
    const user = decodeURIComponent(url.username);
    const m = /^[^.]+\.([a-z]{20})$/.exec(user);
    return { kind: 'hosted', host, ref: m ? (m[1] ?? null) : null, reason: 'Supabase pooler host' };
  }
  return { kind: 'invalid', host, ref: null, reason: 'unknown host (fail closed)' };
}

export interface IdentityInput {
  declaredRef: string | null;
  linkedRef: string | null;
  projectId?: string | undefined;
  target?: string | undefined;
}

// The supplied project id is required and must equal the declared project; the optional cross-checks
// (linked ref file, target host) must also equal it when present.
export function checkIdentity(i: IdentityInput): string[] {
  const errors: string[] = [];
  if (i.declaredRef === null || !REF.test(i.declaredRef)) {
    errors.push('supabase/hosted-project.json is missing or its ref is not a 20-letter project ref.');
    return errors;
  }
  if (i.projectId === undefined) errors.push('--project-id is required (the project id used in MCP calls).');
  else if (i.projectId !== i.declaredRef) errors.push(`project id ${i.projectId} is not the declared dev project (${i.declaredRef}).`);
  if (i.linkedRef !== null && i.linkedRef !== i.declaredRef) {
    errors.push(`supabase/.temp/project-ref (${i.linkedRef}) differs from the declared dev project (${i.declaredRef}).`);
  }
  if (i.target !== undefined) {
    const t = classifyTarget(i.target);
    if (t.kind !== 'hosted') errors.push(`target host "${t.host}" is not a Supabase hosted project (${t.reason}).`);
    else if (t.ref !== i.declaredRef) errors.push(`target project ref ${t.ref ?? '(none)'} is not the declared dev project (${i.declaredRef}).`);
  }
  return errors;
}

// Automated database tests must never touch a hosted project (Req 23.50).
export function checkTestTarget(target: string, declaredRef: string | null, linkedRef: string | null): string[] {
  const t = classifyTarget(target);
  const errors: string[] = [];
  if (t.kind === 'hosted') errors.push(`refusing: "${t.host}" is a hosted Supabase project; tests never run against hosted projects.`);
  if (t.kind === 'invalid') errors.push(`refusing: target is not a loopback host (${t.reason}).`);
  if (t.ref !== null && (t.ref === declaredRef || t.ref === linkedRef)) errors.push('refusing: target ref matches the dev project.');
  return errors;
}

export const MIGRATION_NAME = /^(\d{4})_([a-z][a-z0-9_]*)\.sql$/;

// Destructive: statements that remove or overwrite data or weaken protection. Heuristic regexes only.
export const DESTRUCTIVE: ReadonlyArray<[RegExp, string]> = [
  [/\bdrop\s+(?:database|schema|table|column|policy|function|trigger|type|index|extension|view|materialized\s+view|sequence|role|constraint|publication)\b/i, 'DROP statement'],
  [/\btruncate\b/i, 'TRUNCATE'],
  [/\bdisable\s+row\s+level\s+security\b/i, 'DISABLE ROW LEVEL SECURITY'],
  [/\bno\s+force\s+row\s+level\s+security\b/i, 'NO FORCE ROW LEVEL SECURITY'],
  [/\bdelete\s+from\b(?![^;]*\bwhere\b)/i, 'DELETE without WHERE'],
  [/\bupdate\s+[^;]*\bset\b(?![^;]*\bwhere\b)/i, 'UPDATE without WHERE'],
  // Changes to objects in the Supabase auth schema (a policy that merely calls auth.uid() is NOT flagged).
  [
    /\b(?:alter\s+table|drop\s+table|create\s+table|insert\s+into|update|delete\s+from|truncate(?:\s+table)?|create\s+(?:or\s+replace\s+)?function|drop\s+function)\s+(?:if\s+(?:not\s+)?exists\s+)?(?:only\s+)?"?auth"?\."?\w/i,
    'change to the Supabase auth schema',
  ],
  [/\bcreate\s+(?:constraint\s+)?trigger\b[^;]*\bon\s+"?auth"?\./i, 'trigger on the Supabase auth schema'],
  // GD-1 fix (2026-11-18): in SQL the verb comes BEFORE the table name. The earlier verb-after pattern never matched real
  // writes and wrongly flagged create policy ... on storage.objects for insert, so it was replaced, not kept.
  [/\b(?:insert\s+into|update|delete\s+from|truncate(?:\s+table)?)\s+(?:only\s+)?"?storage"?\."?(?:objects|buckets)\b/i, 'direct write to storage tables'],
];

// Review findings: not destructive, but the owner should look at them. Also heuristic.
export function reviewFindings(content: string): string[] {
  const sql = stripSqlComments(normalizeSql(content));
  const out: string[] = [];
  if (/\bgrant\b[^;]*\bto\s+[^;]*\b(?:anon|public)\b/i.test(sql)) out.push('GRANT to anon/public');
  if (/\busing\s*\(\s*true\s*\)|\bwith\s+check\s*\(\s*true\s*\)/i.test(sql)) out.push('permissive policy (USING/WITH CHECK true)');
  if (/\bexecute\s+(?:format\s*\(|')/i.test(sql)) out.push('dynamic SQL (EXECUTE)');
  if (/\bsecurity\s+definer\b/i.test(sql) && !/\bset\s+search_path\b/i.test(sql)) out.push('SECURITY DEFINER without SET search_path');
  if (/\bcreate\s+table\b/i.test(sql) && !/\benable\s+row\s+level\s+security\b/i.test(sql)) out.push('CREATE TABLE without ENABLE ROW LEVEL SECURITY in this file');
  return out;
}

export function normalizeSql(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}
export function sha256(text: string): string {
  return createHash('sha256').update(normalizeSql(text), 'utf8').digest('hex');
}
export function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
}

export interface MigrationFile {
  name: string;
  content: string;
}
export function lintMigrations(files: MigrationFile[]): string[] {
  const errors: string[] = [];
  const seen = new Set<number>();
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name));
  let expected = 1;
  for (const f of sorted) {
    const m = MIGRATION_NAME.exec(f.name);
    if (!m) {
      errors.push(`${f.name}: name must match NNNN_snake_case.sql.`);
      continue;
    }
    const n = Number(m[1]);
    if (seen.has(n)) errors.push(`${f.name}: duplicate number ${m[1]}.`);
    seen.add(n);
    if (n !== expected) errors.push(`${f.name}: expected number ${String(expected).padStart(4, '0')} (numbers are contiguous from 0001).`);
    expected = n + 1;
    const head = normalizeSql(f.content).split('\n').slice(0, 20).join('\n');
    for (const key of ['Purpose', 'Requirements', 'Rollback']) {
      if (!new RegExp(`^--\\s*${key}:\\s*\\S`, 'mi').test(head)) errors.push(`${f.name}: header comment "-- ${key}: ..." missing in the first 20 lines.`);
    }
    if (f.content.trim() === '') errors.push(`${f.name}: empty migration.`);
  }
  return errors;
}
export function destructiveFindings(content: string): string[] {
  const sql = stripSqlComments(normalizeSql(content));
  return [...new Set(DESTRUCTIVE.filter(([re]) => re.test(sql)).map(([, label]) => label))];
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}
export interface RepoState {
  declaredRef: string | null;
  declaredName: string | null;
  linkedRef: string | null;
  files: MigrationFile[];
}
export function loadRepoState(root: string): RepoState {
  const declared = readJson<{ ref?: string; name?: string }>(join(root, 'supabase', 'hosted-project.json'));
  const linkedPath = join(root, 'supabase', '.temp', 'project-ref');
  const migDir = join(root, 'supabase', 'migrations');
  const files = existsSync(migDir)
    ? readdirSync(migDir)
        .filter((n) => n.endsWith('.sql'))
        .sort()
        .map((name) => ({ name, content: readFileSync(join(migDir, name), 'utf8') }))
    : [];
  return {
    declaredRef: declared?.ref ?? null,
    declaredName: declared?.name ?? null,
    linkedRef: existsSync(linkedPath) ? readFileSync(linkedPath, 'utf8').trim() : null,
    files,
  };
}

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function run(argv: string[], root: string, env: Record<string, string | undefined>): { code: number; lines: string[] } {
  const mode = arg(argv, '--mode');
  const state = loadRepoState(root);
  const lines: string[] = [];
  const target = arg(argv, '--target') ?? env['NEXT_PUBLIC_SUPABASE_URL'];
  const projectId = arg(argv, '--project-id');
  let errors: string[] = [];
  const identityNote = () => {
    if (state.linkedRef === null) lines.push('note: supabase/.temp/project-ref is absent (optional CLI link metadata); that cross-check was skipped.');
  };
  if (mode === 'migrations') {
    errors = lintMigrations(state.files);
    lines.push(`migrations: ${state.files.length} file(s) checked`);
  } else if (mode === 'hosted-read') {
    errors = checkIdentity({ declaredRef: state.declaredRef, linkedRef: state.linkedRef, projectId, target });
    if (errors.length === 0) {
      lines.push(`hosted-read: project id matches the declared project ${state.declaredRef ?? '?'} (local check only; compare with MCP list_projects).`);
      identityNote();
    }
  } else if (mode === 'preflight') {
    errors = checkIdentity({ declaredRef: state.declaredRef, linkedRef: state.linkedRef, projectId, target });
    const name = arg(argv, '--migration');
    const file = state.files.find((f) => f.name === name);
    if (name === undefined || file === undefined) errors.push('preflight needs --migration <existing file in supabase/migrations>.');
    else errors.push(...lintMigrations(state.files));
    if (errors.length === 0 && file !== undefined) {
      lines.push('PREFLIGHT (local checks only). This does NOT authorize or perform any database change.');
      lines.push(`project: ${state.declaredName ?? '?'} (${state.declaredRef ?? '?'})`);
      lines.push(`migration: ${file.name}  sha256: ${sha256(file.content)}  lines: ${normalizeSql(file.content).split('\n').length}`);
      const destructive = destructiveFindings(file.content);
      lines.push(destructive.length > 0 ? `DESTRUCTIVE (show the owner before approval): ${destructive.join(', ')}` : 'destructive scan: nothing flagged (heuristic, not a guarantee)');
      const review = reviewFindings(file.content);
      if (review.length > 0) lines.push(`REVIEW: ${review.join('; ')}`);
      identityNote();
      lines.push('Next: show the owner the file, the project and the effects. Apply ONLY after the owner explicitly approves in the conversation, using the Supabase MCP apply_migration tool.');
    }
  } else if (mode === 'sha256') {
    const f = arg(argv, '--file');
    if (f === undefined || !existsSync(resolve(root, f))) errors.push('--file <existing path> is required.');
    else lines.push(sha256(readFileSync(resolve(root, f), 'utf8')));
  } else if (mode === 'test-target') {
    if (target === undefined) errors.push('no test target given (--target); automated DB tests are DEFERRED until an owner-approved isolated test strategy exists.');
    else errors = checkTestTarget(target, state.declaredRef, state.linkedRef);
    if (errors.length === 0) lines.push('test-target: OK (loopback target)');
  } else errors.push('unknown --mode (migrations | hosted-read | preflight | test-target | sha256).');
  for (const e of errors) lines.push(`REFUSED: ${e}`);
  return { code: errors.length === 0 ? 0 : 1, lines };
}

function selftest(): number {
  const R = 'abcdefghijklmnopqrst';
  const OTHER = 'tsrqponmlkjihgfedcba';
  const results: Array<[string, boolean]> = [];
  const t = (name: string, ok: boolean) => results.push([name, ok]);
  t('localhost local', classifyTarget('postgresql://postgres:x@localhost:54322/postgres').kind === 'local');
  t('hosted api', classifyTarget(`https://${R}.supabase.co`).ref === R);
  t('pooler user ref', classifyTarget(`postgresql://postgres.${R}:x@aws-0-us-east-1.pooler.supabase.com:6543/postgres`).ref === R);
  t('lookalike localhost refused', classifyTarget('http://localhost.evil.com').kind === 'invalid');
  t('lookalike supabase refused', classifyTarget(`https://${R}.supabase.co.evil.com`).kind === 'invalid');
  t('identity ok', checkIdentity({ declaredRef: R, linkedRef: R, projectId: R, target: `https://${R}.supabase.co` }).length === 0);
  t('identity needs project id', checkIdentity({ declaredRef: R, linkedRef: R }).length === 1);
  t('identity project id mismatch', checkIdentity({ declaredRef: R, linkedRef: null, projectId: OTHER }).length === 1);
  t('identity linked mismatch', checkIdentity({ declaredRef: R, linkedRef: OTHER, projectId: R }).length === 1);
  t('identity missing declaration', checkIdentity({ declaredRef: null, linkedRef: null, projectId: R }).length === 1);
  t('test target hosted refused', checkTestTarget(`https://${R}.supabase.co`, R, R).length >= 1);
  t('test target local ok', checkTestTarget('postgresql://postgres:x@127.0.0.1:54322/postgres', R, R).length === 0);
  const head = '-- Purpose: x\n-- Requirements: 1\n-- Rollback: y\n';
  const good: MigrationFile = { name: '0001_core.sql', content: `${head}create table t(); alter table t enable row level security;\n` };
  t('lint ok', lintMigrations([good]).length === 0);
  t('lint bad name', lintMigrations([{ ...good, name: 'core.sql' }]).length === 1);
  t('lint gap', lintMigrations([{ ...good, name: '0002_core.sql' }]).length === 1);
  t('lint header missing', lintMigrations([{ ...good, content: 'create table t();\n' }]).length === 3);
  t('destructive drop', destructiveFindings('DROP TABLE x;').length === 1);
  t('destructive comment ignored', destructiveFindings('-- drop table x;\nselect 1;').length === 0);
  t('GD-1 insert storage.objects', destructiveFindings('insert into storage.objects (id) values (1);').length === 1);
  t('GD-1 update storage.objects', destructiveFindings("update storage.objects set name = 'x' where id = 1;").length === 1);
  t('GD-1 delete storage.objects', destructiveFindings('delete from storage.objects where id = 1;').length === 1);
  t('GD-1 insert storage.buckets', destructiveFindings("insert into storage.buckets (id) values ('b');").length === 1);
  t('storage policy not flagged', destructiveFindings('create policy p on storage.objects for insert to authenticated with check (bucket_id = \'x\');').length === 0);
  t('auth.uid policy not flagged', destructiveFindings('create policy p on t for select using (auth.uid() = user_id);').length === 0);
  t('auth trigger flagged', destructiveFindings('create trigger x after insert on auth.users for each row execute function app.f();').length === 1);
  t('review grant anon', reviewFindings('grant select on t to anon;').length === 1);
  t('review clean', reviewFindings(good.content).length === 0);
  const root = mkdtempSync(join(tmpdir(), 'tt-guard-'));
  try {
    mkdirSync(join(root, 'supabase', 'migrations'), { recursive: true });
    writeFileSync(join(root, 'supabase', 'hosted-project.json'), JSON.stringify({ ref: R, name: 'Test' }));
    writeFileSync(join(root, 'supabase', 'migrations', good.name), good.content);
    t('run migrations ok', run(['--mode', 'migrations'], root, {}).code === 0);
    t('run read ok', run(['--mode', 'hosted-read', '--project-id', R], root, {}).code === 0);
    t('run read refuses without id', run(['--mode', 'hosted-read'], root, {}).code === 1);
    t('run preflight ok', run(['--mode', 'preflight', '--project-id', R, '--migration', good.name], root, {}).code === 0);
    t('run preflight refuses wrong id', run(['--mode', 'preflight', '--project-id', OTHER, '--migration', good.name], root, {}).code === 1);
    t('run test-target refuses hosted', run(['--mode', 'test-target', '--target', `https://${R}.supabase.co`], root, {}).code === 1);
    t('run unknown mode refused', run(['--mode', 'hosted-write'], root, {}).code === 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  let failed = 0;
  for (const [name, ok] of results) {
    if (!ok) {
      failed++;
      console.error(`FAIL ${name}`);
    }
  }
  console.log(`db-target-guard selftest: ${results.length - failed}/${results.length} passed`);
  return failed === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const argv = process.argv.slice(2);
  if (argv.includes('--selftest')) process.exit(selftest());
  const { code, lines } = run(argv, resolve(import.meta.dirname, '..'), process.env);
  for (const l of lines) (l.startsWith('REFUSED') ? console.error : console.log)(l);
  process.exit(code);
}