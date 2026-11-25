// Task 5.2 (updated 2026-11-18 after the approval ledger was removed): pure tests of scripts/db-target-guard.ts
// (Property 47; Req 23.50, 24.12, 24.13). Local logic and temp-directory fixtures only: no network, no Supabase
// MCP, no database, no Docker, no .env.local. The guard is a local preflight: it never authorizes anything and it
// does NOT query MCP, so every "MCP id" test exercises the --project-id value the caller types in.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkIdentity,
  checkTestTarget,
  classifyTarget,
  destructiveFindings,
  lintMigrations,
  loadRepoState,
  reviewFindings,
  run,
  sha256,
  type MigrationFile,
} from './db-target-guard.ts';

// Synthetic project refs (20 lowercase letters). They are not the real project's ref.
const R = 'abcdefghijklmnopqrst';
const OTHER = 'tsrqponmlkjihgfedcba';
const HEADER = '-- Purpose: test\n-- Requirements: 24.12\n-- Rollback: none (additive)\n';
const GOOD: MigrationFile = { name: '0001_core.sql', content: `${HEADER}create table t (id int);\nalter table t enable row level security;\n` };
const refArb = fc
  .array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split('')), { minLength: 20, maxLength: 20 })
  .map((a) => a.join(''));

const tempRoots: string[] = [];
function makeRepo(opts: { declared?: string | null; linked?: string | null; files?: MigrationFile[] }): string {
  const root = mkdtempSync(join(tmpdir(), 'tt-guard-test-'));
  tempRoots.push(root);
  mkdirSync(join(root, 'supabase', 'migrations'), { recursive: true });
  mkdirSync(join(root, 'supabase', '.temp'), { recursive: true });
  if (opts.declared !== null) writeFileSync(join(root, 'supabase', 'hosted-project.json'), JSON.stringify({ ref: opts.declared ?? R, name: 'Test Project' }));
  if (opts.linked !== null) writeFileSync(join(root, 'supabase', '.temp', 'project-ref'), `${opts.linked ?? R}\n`);
  for (const f of opts.files ?? []) writeFileSync(join(root, 'supabase', 'migrations', f.name), f.content);
  return root;
}
afterEach(() => {
  while (tempRoots.length > 0) rmSync(tempRoots.pop() as string, { recursive: true, force: true });
});

describe('classifyTarget: hosted hosts', () => {
  it.each([
    [`https://${R}.supabase.co`, R],
    [`https://db.${R}.supabase.co`, R],
    [`postgresql://postgres:pw@db.${R}.supabase.co:5432/postgres`, R],
    [`https://${R}.supabase.in`, R],
    [`https://${R}.supabase.red`, R],
    [`${R}.supabase.co`, R],
    [`HTTPS://${R.toUpperCase()}.SUPABASE.CO`, R],
    [`https://${R}.supabase.co.`, R],
  ])('%s is hosted with the ref extracted', (input, ref) => {
    const t = classifyTarget(input);
    expect(t.kind).toBe('hosted');
    expect(t.ref).toBe(ref);
  });

  it('takes the pooler ref from the user name, including a percent-encoded dot', () => {
    expect(classifyTarget(`postgresql://postgres.${R}:pw@aws-0-us-east-1.pooler.supabase.com:6543/postgres`)).toMatchObject({ kind: 'hosted', ref: R });
    expect(classifyTarget(`postgresql://postgres%2E${R}:pw@aws-0-us-east-1.pooler.supabase.com:6543/postgres`)).toMatchObject({ kind: 'hosted', ref: R });
  });

  it('classifies a pooler host without a ref as hosted with no ref (never local)', () => {
    expect(classifyTarget('postgresql://postgres:pw@aws-0-eu-west-1.pooler.supabase.com:6543/postgres')).toMatchObject({ kind: 'hosted', ref: null });
  });
});

describe('classifyTarget: loopback, look-alike and malicious hosts', () => {
  it.each(['localhost', 'http://localhost:54321', 'postgresql://postgres:pw@127.0.0.1:5432/postgres', 'http://[::1]:3000', 'http://localhost.'])(
    '%s is local (loopback)',
    (input) => {
      expect(classifyTarget(input).kind).toBe('local');
    },
  );

  it.each([
    'localhost.example.com',
    'http://localhost.evil.com',
    'http://127.0.0.1.nip.io',
    'http://localhost@evil.com',
    'http://evil.com#@localhost',
    `https://${R}.supabase.co.evil.com`,
    `https://${R}.supabase.com`,
    `https://x${R}.supabase.co`,
    `https://${R.slice(1)}.supabase.co`,
    `https://${R.toUpperCase()}1.supabase.co`,
    `https://supabase.co/${R}`,
    `https://evil.com/${R}.supabase.co`,
    'https://db.internal.example:5432/postgres',
    'https://pooler.supabase.com.evil.com',
    'http://localhost:pw@evil.com',
  ])('%s is invalid (fail closed), never local or hosted', (input) => {
    expect(classifyTarget(input).kind).toBe('invalid');
  });

  it.each(['', '   ', '\t\n', '://', 'http://', '//'])('%j is invalid', (input) => {
    expect(classifyTarget(input).kind).toBe('invalid');
  });

  it('a percent-encoded hosted host never becomes a local target', () => {
    const encoded = `https://%${R.charCodeAt(0).toString(16)}${R.slice(1)}.supabase.co`;
    expect(classifyTarget(encoded).kind).not.toBe('local');
  });

  it('credentials do not change the host that is classified', () => {
    expect(classifyTarget(`postgresql://localhost:pw@db.${R}.supabase.co/postgres`)).toMatchObject({ kind: 'hosted', ref: R });
    expect(classifyTarget('postgresql://user:pw@localhost/postgres').kind).toBe('local');
  });
});

describe('checkIdentity (identity as typed in; the guard does not query MCP)', () => {
  it('accepts a matching declared ref, linked ref, supplied project id and hosted target', () => {
    expect(checkIdentity({ declaredRef: R, linkedRef: R, projectId: R, target: `https://${R}.supabase.co` })).toEqual([]);
  });

  it('requires the project id: a target alone or nothing at all is refused', () => {
    expect(checkIdentity({ declaredRef: R, linkedRef: R })).toHaveLength(1);
    expect(checkIdentity({ declaredRef: R, linkedRef: R, target: `https://db.${R}.supabase.co` })).toHaveLength(1);
    expect(checkIdentity({ declaredRef: R, linkedRef: R, projectId: R })).toEqual([]);
  });

  it('refuses a supplied project id that differs from the declared ref', () => {
    expect(checkIdentity({ declaredRef: R, linkedRef: R, projectId: OTHER })).toHaveLength(1);
  });

  it('refuses when the declared ref is a different project than the one supplied', () => {
    expect(checkIdentity({ declaredRef: OTHER, linkedRef: OTHER, projectId: R })).toHaveLength(1);
  });

  it('refuses a linked ref that differs from the declared ref', () => {
    expect(checkIdentity({ declaredRef: R, linkedRef: OTHER, projectId: R })).toHaveLength(1);
  });

  it('refuses a target whose host belongs to another project', () => {
    expect(checkIdentity({ declaredRef: R, linkedRef: R, projectId: R, target: `https://${OTHER}.supabase.co` })).toHaveLength(1);
    expect(checkIdentity({ declaredRef: R, linkedRef: R, projectId: R, target: `postgresql://postgres.${OTHER}:pw@aws-0-us-east-1.pooler.supabase.com/postgres` })).toHaveLength(1);
  });

  it('refuses local, look-alike and ref-less pooler targets for hosted operations', () => {
    for (const target of ['http://localhost:54321', 'http://localhost.evil.com', `https://${R}.supabase.co.evil.com`, 'postgresql://postgres:pw@aws-0-eu-west-1.pooler.supabase.com/postgres']) {
      expect(checkIdentity({ declaredRef: R, linkedRef: R, projectId: R, target }).length).toBeGreaterThan(0);
    }
  });

  it.each([null, '', 'abc', R.slice(1), `${R}x`, R.toUpperCase(), '12345678901234567890'])('refuses a missing or malformed declared ref (%j)', (declared) => {
    const errors = checkIdentity({ declaredRef: declared, linkedRef: R, projectId: R, target: `https://${R}.supabase.co` });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/hosted-project\.json/);
  });

  it('Property 47 (hosted operations): accepts only the declared project, for any refs', () => {
    fc.assert(
      fc.property(refArb, refArb, refArb, refArb, (declared, linked, projectId, targetRef) => {
        const errors = checkIdentity({ declaredRef: declared, linkedRef: linked, projectId, target: `https://${targetRef}.supabase.co` });
        const allSame = declared === linked && declared === projectId && declared === targetRef;
        expect(errors.length === 0).toBe(allSame);
      }),
      { numRuns: 300 },
    );
  });
});

describe('checkTestTarget: a hosted target is never a test target (Req 23.50)', () => {
  const hosted = [
    `https://${R}.supabase.co`,
    `postgresql://postgres:pw@db.${R}.supabase.co:5432/postgres`,
    `postgresql://postgres.${R}:pw@aws-0-us-east-1.pooler.supabase.com:6543/postgres`,
    'postgresql://postgres:pw@aws-0-eu-west-1.pooler.supabase.com:6543/postgres',
    `https://${OTHER}.supabase.co`,
  ];
  it.each(hosted)('%s is refused', (target) => {
    expect(checkTestTarget(target, R, R).length).toBeGreaterThan(0);
  });

  it('flags a target whose ref equals the declared or the linked project', () => {
    expect(checkTestTarget(`https://${R}.supabase.co`, R, null).join(' ')).toMatch(/matches the dev project/);
    expect(checkTestTarget(`https://${R}.supabase.co`, null, R).join(' ')).toMatch(/matches the dev project/);
  });

  it.each(['localhost.example.com', 'http://localhost.evil.com', 'http://127.0.0.1.nip.io', 'http://localhost@evil.com', '', 'db.internal:5432'])(
    'look-alike or unknown target %j is refused',
    (target) => {
      expect(checkTestTarget(target, R, R).length).toBeGreaterThan(0);
    },
  );

  it('accepts loopback targets (the loopback allowance is kept; no test database exists)', () => {
    for (const target of ['postgresql://postgres:pw@127.0.0.1:5432/postgres', 'localhost', 'http://[::1]:3000']) {
      expect(checkTestTarget(target, R, R)).toEqual([]);
    }
  });

  it('Property 47 (test targets): no hosted form of any ref is ever accepted', () => {
    fc.assert(
      fc.property(
        refArb,
        fc.constantFrom('direct', 'db', 'pooler', 'in', 'red'),
        fc.boolean(),
        fc.constantFrom('', 'postgres:pw@', 'localhost:pw@', 'x@'),
        (ref, form, upper, userinfo) => {
          const host =
            form === 'direct' ? `${ref}.supabase.co` : form === 'db' ? `db.${ref}.supabase.co` : form === 'in' ? `${ref}.supabase.in` : form === 'red' ? `${ref}.supabase.red` : 'aws-0-us-east-1.pooler.supabase.com';
          const user = form === 'pooler' ? `postgres.${ref}:pw@` : userinfo;
          const target = `postgresql://${user}${upper ? host.toUpperCase() : host}:5432/postgres`;
          expect(checkTestTarget(target, R, R).length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('Property 47 (test targets): anything accepted is loopback', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (s) => {
        if (checkTestTarget(s, R, R).length === 0) expect(classifyTarget(s).kind).toBe('local');
      }),
      { numRuns: 500 },
    );
  });
});

describe('lintMigrations and sha256', () => {
  it('accepts an empty list and a well-formed first migration', () => {
    expect(lintMigrations([])).toEqual([]);
    expect(lintMigrations([GOOD])).toEqual([]);
  });

  it.each(['core.sql', '0001_Core.sql', '001_core.sql', '0001-core.sql', '0001_core.SQL'])('rejects the file name %s', (name) => {
    expect(lintMigrations([{ ...GOOD, name }]).length).toBeGreaterThan(0);
  });

  it('rejects gaps, duplicates, missing headers and empty files', () => {
    expect(lintMigrations([{ ...GOOD, name: '0002_core.sql' }])).toHaveLength(1);
    expect(lintMigrations([GOOD, { ...GOOD, name: '0003_more.sql' }])).toHaveLength(1);
    expect(lintMigrations([GOOD, { ...GOOD, name: '0001_other.sql' }]).length).toBeGreaterThan(0);
    expect(lintMigrations([{ ...GOOD, content: 'create table t();\n' }])).toHaveLength(3);
    expect(lintMigrations([{ ...GOOD, content: '   \n' }]).length).toBeGreaterThan(0);
  });

  it('sha256 ignores line-ending style and changes with any content edit', () => {
    expect(sha256('a\r\nb\r\n')).toBe(sha256('a\nb\n'));
    expect(sha256('a\rb')).toBe(sha256('a\nb'));
    expect(sha256('a\nb\n')).not.toBe(sha256('a\nb \n'));
    expect(sha256(GOOD.content)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('destructiveFindings', () => {
  it.each([
    'drop table x;',
    'DROP SCHEMA app CASCADE;',
    'alter table x drop column c;',
    'drop policy p on x;',
    'drop view v;',
    'drop materialized view v;',
    'drop sequence s;',
    'drop role r;',
    'alter table x drop constraint c;',
    'truncate x;',
    'alter table x disable row level security;',
    'delete from x;',
    'update x set a = 1;',
    'alter table auth.users add column c int;',
    'create trigger t after insert on auth.users for each row execute function app.f();',
  ])('flags %s', (sql) => {
    expect(destructiveFindings(sql).length).toBeGreaterThan(0);
  });

  describe('GD-1: direct writes to storage tables (verb before the table name)', () => {
    it.each([
      'insert into storage.objects (id) values (1);',
      "update storage.objects set name = 'x' where id = 1;",
      'delete from storage.objects where id = 1;',
      "insert into storage.buckets (id, name) values ('b', 'b');",
    ])('flags %s', (sql) => {
      expect(destructiveFindings(sql)).toContain('direct write to storage tables');
    });

    it('also flags schema-qualified, quoted, mixed-case and truncate forms', () => {
      expect(destructiveFindings('INSERT INTO "storage"."objects" (id) VALUES (1);')).toContain('direct write to storage tables');
      expect(destructiveFindings('Delete   From\n storage.buckets where id = 1;')).toContain('direct write to storage tables');
      expect(destructiveFindings('truncate table storage.objects;')).toContain('direct write to storage tables');
    });

    it('does not flag a storage RLS policy or a read of storage tables', () => {
      expect(destructiveFindings("create policy p on storage.objects for insert to authenticated with check (bucket_id = 'x');")).toEqual([]);
      expect(destructiveFindings("create policy p on storage.objects for delete to authenticated using (bucket_id = 'x');")).toEqual([]);
      expect(destructiveFindings('select count(*) from storage.objects;')).toEqual([]);
    });
  });

  it.each([
    'create table x (id int); alter table x enable row level security;',
    'delete from x where id = 1;',
    'update x set a = 1 where id = 2;',
    '-- drop table x;\nselect 1;',
    '/* truncate x */ select 1;',
    'create policy p on t for select using (auth.uid() = user_id);',
    'select auth.uid();',
  ])('does not flag %s', (sql) => {
    expect(destructiveFindings(sql)).toEqual([]);
  });
});

describe('reviewFindings (non-destructive items the owner should look at)', () => {
  it.each([
    ['GRANT to anon/public', 'grant select on table t to anon;'],
    ['GRANT to anon/public', 'grant all on t to authenticated, public;'],
    ['permissive policy (USING/WITH CHECK true)', 'create policy p on t for select using (true);'],
    ['permissive policy (USING/WITH CHECK true)', 'create policy p on t for insert with check ( true );'],
    ['dynamic SQL (EXECUTE)', "do $$ begin execute 'select 1'; end $$;"],
    ['SECURITY DEFINER without SET search_path', 'create function f() returns int language sql security definer as $$ select 1 $$;'],
    ['CREATE TABLE without ENABLE ROW LEVEL SECURITY in this file', 'create table t (id int);'],
  ])('reports %s', (label, sql) => {
    expect(reviewFindings(sql)).toContain(label);
  });

  it('reports nothing for a table with RLS and a pinned SECURITY DEFINER function', () => {
    expect(reviewFindings(GOOD.content)).toEqual([]);
    expect(reviewFindings("create function f() returns int language sql security definer set search_path = '' as $$ select 1 $$;")).toEqual([]);
  });

  it('does not treat a trigger definition (EXECUTE FUNCTION) as dynamic SQL', () => {
    expect(reviewFindings('create trigger t before insert on x for each row execute function app.f();')).toEqual([]);
  });
});

describe('run(): modes against a temporary repository fixture', () => {
  const env = {};

  it('migrations mode reports the file count and refuses a bad file name', () => {
    const ok = run(['--mode', 'migrations'], makeRepo({ files: [GOOD] }), env);
    expect(ok.code).toBe(0);
    expect(ok.lines.join('\n')).toMatch(/1 file\(s\) checked/);
    expect(run(['--mode', 'migrations'], makeRepo({ files: [{ ...GOOD, name: 'bad.sql' }] }), env).code).toBe(1);
    expect(run(['--mode', 'migrations'], makeRepo({}), env).code).toBe(0);
  });

  it('hosted-read accepts the declared project id and refuses everything else', () => {
    const root = makeRepo({});
    expect(run(['--mode', 'hosted-read', '--project-id', R], root, env).code).toBe(0);
    expect(run(['--mode', 'hosted-read', '--project-id', OTHER], root, env).code).toBe(1);
    expect(run(['--mode', 'hosted-read', '--project-id', R, '--target', `https://${R}.supabase.co`], root, env).code).toBe(0);
    expect(run(['--mode', 'hosted-read', '--project-id', R, '--target', `https://${OTHER}.supabase.co`], root, env).code).toBe(1);
  });

  it('refuses when no project id is supplied, even with a matching target (missing identity is never a valid target)', () => {
    const root = makeRepo({});
    const out = run(['--mode', 'hosted-read'], root, env);
    expect(out.code).toBe(1);
    expect(out.lines.join('\n')).toMatch(/--project-id is required/);
    expect(run(['--mode', 'hosted-read', '--target', `https://${R}.supabase.co`], root, env).code).toBe(1);
    expect(run(['--mode', 'hosted-read'], root, { NEXT_PUBLIC_SUPABASE_URL: `https://${R}.supabase.co` }).code).toBe(1);
  });

  it('uses NEXT_PUBLIC_SUPABASE_URL from the supplied env object as an extra cross-check only', () => {
    const root = makeRepo({});
    expect(run(['--mode', 'hosted-read', '--project-id', R], root, { NEXT_PUBLIC_SUPABASE_URL: `https://${R}.supabase.co` }).code).toBe(0);
    expect(run(['--mode', 'hosted-read', '--project-id', R], root, { NEXT_PUBLIC_SUPABASE_URL: `https://${OTHER}.supabase.co` }).code).toBe(1);
    expect(run(['--mode', 'hosted-read', '--project-id', R], root, { NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321' }).code).toBe(1);
  });

  it('refuses when the linked project ref differs from the declared one', () => {
    expect(run(['--mode', 'hosted-read', '--project-id', R], makeRepo({ linked: OTHER }), env).code).toBe(1);
  });

  it('refuses when hosted-project.json is missing or holds a different project than the one supplied', () => {
    expect(run(['--mode', 'hosted-read', '--project-id', R], makeRepo({ declared: null }), env).code).toBe(1);
    expect(run(['--mode', 'hosted-read', '--project-id', R], makeRepo({ declared: OTHER, linked: OTHER }), env).code).toBe(1);
  });

  it('preflight needs an identity and an existing migration, and prints a review summary', () => {
    const root = makeRepo({ files: [GOOD] });
    const out = run(['--mode', 'preflight', '--project-id', R, '--migration', GOOD.name], root, env);
    expect(out.code).toBe(0);
    const text = out.lines.join('\n');
    expect(text).toContain(`migration: ${GOOD.name}`);
    expect(text).toContain(`sha256: ${sha256(GOOD.content)}`);
    expect(text).toContain(`project: Test Project (${R})`);
    expect(run(['--mode', 'preflight', '--project-id', R], root, env).code).toBe(1);
    expect(run(['--mode', 'preflight', '--project-id', R, '--migration', '0002_x.sql'], root, env).code).toBe(1);
    expect(run(['--mode', 'preflight', '--project-id', OTHER, '--migration', GOOD.name], root, env).code).toBe(1);
    expect(run(['--mode', 'preflight', '--migration', GOOD.name], root, env).code).toBe(1);
  });

  it('preflight never claims authorization or approval', () => {
    const out = run(['--mode', 'preflight', '--project-id', R, '--migration', GOOD.name], makeRepo({ files: [GOOD] }), env);
    const text = out.lines.join('\n');
    expect(text).toMatch(/does NOT authorize/);
    expect(text).toMatch(/explicitly approves in the conversation/);
    expect(text).not.toMatch(/\bapproved\b/i);
  });

  it('preflight lints the whole folder and shows destructive and review findings without blocking', () => {
    const drop: MigrationFile = { name: '0001_drop.sql', content: `${HEADER}drop table x;\ncreate table y (id int);\n` };
    const out = run(['--mode', 'preflight', '--project-id', R, '--migration', drop.name], makeRepo({ files: [drop] }), env);
    expect(out.code).toBe(0);
    const text = out.lines.join('\n');
    expect(text).toMatch(/DESTRUCTIVE .*DROP statement/);
    expect(text).toMatch(/REVIEW: .*CREATE TABLE without ENABLE ROW LEVEL SECURITY/);
    const gap = run(['--mode', 'preflight', '--project-id', R, '--migration', GOOD.name], makeRepo({ files: [GOOD, { ...GOOD, name: '0003_more.sql' }] }), env);
    expect(gap.code).toBe(1);
  });

  it('preflight flags a direct storage write (GD-1) in its output', () => {
    const f: MigrationFile = { name: '0001_storage.sql', content: `${HEADER}insert into storage.buckets (id, name) values ('b', 'b');\n` };
    const out = run(['--mode', 'preflight', '--project-id', R, '--migration', f.name], makeRepo({ files: [f] }), env);
    expect(out.lines.join('\n')).toMatch(/DESTRUCTIVE .*direct write to storage tables/);
  });

  it('the removed hosted-write mode is an unknown mode (there is no approval-based write gate any more)', () => {
    const out = run(['--mode', 'hosted-write', '--project-id', R, '--migration', GOOD.name], makeRepo({ files: [GOOD] }), env);
    expect(out.code).toBe(1);
    expect(out.lines.join('\n')).toMatch(/unknown --mode/);
  });

  it('test-target refuses hosted targets, refuses a missing target (DEFERRED), accepts loopback', () => {
    const root = makeRepo({});
    expect(run(['--mode', 'test-target', '--target', `https://${R}.supabase.co`], root, env).code).toBe(1);
    expect(run(['--mode', 'test-target', '--target', `https://${OTHER}.supabase.co`], root, env).code).toBe(1);
    expect(run(['--mode', 'test-target', '--target', 'localhost.example.com'], root, env).code).toBe(1);
    const none = run(['--mode', 'test-target'], root, env);
    expect(none.code).toBe(1);
    expect(none.lines.join('\n')).toMatch(/DEFERRED/);
    expect(run(['--mode', 'test-target', '--target', 'postgresql://postgres:pw@127.0.0.1:5432/postgres'], root, env).code).toBe(0);
  });

  it('test-target takes its default from the supplied env object and still refuses a hosted URL', () => {
    expect(run(['--mode', 'test-target'], makeRepo({}), { NEXT_PUBLIC_SUPABASE_URL: `https://${R}.supabase.co` }).code).toBe(1);
  });

  it('sha256 mode prints the hash of an existing file and refuses a missing one', () => {
    const root = makeRepo({ files: [GOOD] });
    const out = run(['--mode', 'sha256', '--file', join('supabase', 'migrations', GOOD.name)], root, env);
    expect(out.code).toBe(0);
    expect(out.lines).toEqual([sha256(GOOD.content)]);
    expect(run(['--mode', 'sha256', '--file', 'nope.sql'], root, env).code).toBe(1);
    expect(run(['--mode', 'sha256'], root, env).code).toBe(1);
  });

  it('refuses an unknown or missing mode', () => {
    expect(run(['--mode', 'apply'], makeRepo({}), env).code).toBe(1);
    expect(run([], makeRepo({}), env).code).toBe(1);
  });
});

describe('real repository files (read only)', () => {
  const root = resolve(import.meta.dirname, '..');
  it('the declared project is well formed and the migrations folder passes the lint', () => {
    const state = loadRepoState(root);
    expect(state.declaredRef).toMatch(/^[a-z]{20}$/);
    expect(state.declaredName).toBeTruthy();
    expect(lintMigrations(state.files)).toEqual([]);
    expect(readFileSync(join(root, 'supabase', 'hosted-project.json'), 'utf8')).toContain('"environment": "development"');
  });

  it('the JSON approval ledger no longer exists (explicit owner approval in the conversation is the only approval)', () => {
    expect(existsSync(join(root, 'supabase', 'migrations', 'approvals.json'))).toBe(false);
  });
});

// Limits that remain after the 2026-11-18 simplification. These tests assert CURRENT behaviour so the limits are
// not mistaken for guarantees; when the guard changes, update them.
describe('KNOWN LIMITATIONS (documented, not security guarantees)', () => {
  it('the guard cannot see which project MCP is really using; it only compares the typed --project-id', () => {
    const out = run(['--mode', 'hosted-read', '--project-id', R], makeRepo({}), {});
    expect(out.code).toBe(0);
    expect(out.lines.join('\n')).toMatch(/compare with MCP list_projects/);
  });

  it('a missing supabase/.temp/project-ref is skipped with a note, not refused', () => {
    expect(checkIdentity({ declaredRef: R, linkedRef: null, projectId: R })).toEqual([]);
    const out = run(['--mode', 'hosted-read', '--project-id', R], makeRepo({ linked: null }), {});
    expect(out.code).toBe(0);
    expect(out.lines.join('\n')).toMatch(/\.temp\/project-ref is absent/);
  });

  it('exit code 0 from preflight is not an approval: it passes for any structurally valid migration', () => {
    const drop: MigrationFile = { name: '0001_drop.sql', content: `${HEADER}drop table x;\n` };
    expect(run(['--mode', 'preflight', '--project-id', R, '--migration', drop.name], makeRepo({ files: [drop] }), {}).code).toBe(0);
  });

  it.each([
    ['ALTER COLUMN TYPE', 'alter table x alter column c type bigint;'],
    ['REVOKE', 'revoke select on table x from authenticated;'],
    ['CREATE OR REPLACE FUNCTION overwriting an existing function', 'create or replace function public.f() returns int language sql as $$ select 2 $$;'],
    ['DROP inside an unrecognised form', 'drop foreign table ft;'],
  ])('the destructive scan does not cover %s', (_label, sql) => {
    expect(destructiveFindings(sql)).toEqual([]);
  });

  it('regex false positive: ON CONFLICT DO UPDATE SET is reported as UPDATE without WHERE', () => {
    expect(destructiveFindings('insert into t (id) values (1) on conflict (id) do update set id = excluded.id;')).toContain('UPDATE without WHERE');
  });

  it('a loopback target is accepted as a test target even if it is a tunnel to a hosted database', () => {
    expect(checkTestTarget('postgresql://postgres:pw@localhost:5432/postgres', R, R)).toEqual([]);
  });
});