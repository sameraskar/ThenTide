// src/domain/security/exceptionTokens.static.test.ts
// Static regression test for remediation KH-1..KH-4 (2026-11-22): exception token representation, single definitions, no user-session sandbox deletion.
// Reads the migration files only (no database). SQL comments are stripped before matching.
// Requirements: 20.7, 20.16, 20.22, 20.25, 20.26, 23.50 (design: "Sandbox purge path", migration 0006 SANDBOX PURGE GATE).

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const migrationsDir = path.resolve(process.cwd(), 'supabase/migrations');

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

const migrations: Array<{ file: string; sql: string }> = fs
  .readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((file) => ({ file, sql: stripSqlComments(fs.readFileSync(path.join(migrationsDir, file), 'utf-8')) }));

function migration(prefix: string): string {
  const m = migrations.find((x) => x.file.startsWith(prefix));
  if (!m) throw new Error(`migration ${prefix} not found`);
  return m.sql;
}

/** Body between the dollar quotes of the (last) definition of the named function in the given SQL. */
function functionBody(sql: string, qualifiedName: string): string {
  const escaped = qualifiedName.replace(/\./g, '\\.');
  const re = new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+${escaped}\\s*\\([\\s\\S]*?\\bas\\s+\\$\\$([\\s\\S]*?)\\$\\$`, 'i');
  const m = re.exec(sql);
  if (!m || m[1] === undefined) throw new Error(`function ${qualifiedName} not found`);
  return m[1];
}

function definitionCount(qualifiedName: string): { total: number; files: string[] } {
  const escaped = qualifiedName.replace(/\./g, '\\.');
  const re = new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+${escaped}\\s*\\(`, 'gi');
  const files: string[] = [];
  let total = 0;
  for (const m of migrations) {
    const n = (m.sql.match(re) ?? []).length;
    total += n;
    if (n > 0) files.push(m.file);
  }
  return { total, files };
}

describe('KH-1: one xid8 representation for exception tokens', () => {
  it('every insert into private.exception_tokens stores pg_current_xact_id()', () => {
    let inserts = 0;
    for (const m of migrations) {
      const re = /insert\s+into\s+private\.exception_tokens/gi;
      let match: RegExpExecArray | null;
      while ((match = re.exec(m.sql)) !== null) {
        inserts++;
        const window = m.sql.slice(match.index, match.index + 300);
        expect(window, `${m.file} must insert pg_current_xact_id()`).toContain('pg_current_xact_id()');
      }
    }
    expect(inserts).toBeGreaterThan(0);
  });

  it('no migration uses txid_current', () => {
    for (const m of migrations) {
      expect(m.sql, m.file).not.toMatch(/txid_current/i);
    }
  });

  it.each([
    ['private.enable_exception', '0006_integrity_triggers.sql'],
    ['private.disable_exception', '0006_integrity_triggers.sql'],
    ['private.exception_active', '0006_integrity_triggers.sql'],
    ['app.guard_append_only', '0006_integrity_triggers.sql'],
  ])('%s is defined in exactly one migration (%s)', (name, file) => {
    const def = definitionCount(name);
    expect(def.total).toBe(1);
    expect(def.files).toEqual([file]);
  });
});

describe('KH-2: sandbox purge stays a trusted worker operation', () => {
  it('no migration mentions the sandbox_reset kind', () => {
    for (const m of migrations) {
      expect(m.sql, m.file).not.toContain('sandbox_reset');
    }
  });

  it('the sandbox_purge gate requires service_role, expired or retired, and has no owner or session_user branch', () => {
    const body = functionBody(migration('0006'), 'private.enable_exception');
    const start = body.indexOf("p_kind = 'sandbox_purge'");
    const end = body.indexOf("p_kind = 'eor_approval'");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const branch = body.slice(start, end);
    expect(branch).toContain("'service_role'");
    expect(branch).toMatch(/expires_at|v_sb_expires/);
    expect(branch).toContain('retired_at');
    expect(branch).not.toMatch(/auth\.uid\(\)/i);
    expect(branch).not.toMatch(/owner/i);
    expect(branch).not.toMatch(/session_user/i);
    expect(branch).not.toMatch(/owns_active_sandbox/i);
  });

  it('the enable_exception kind list is exactly demo_seed, sandbox_clone, sandbox_purge, eor_approval', () => {
    const body = functionBody(migration('0006'), 'private.enable_exception');
    const m = /p_kind\s+not\s+in\s*\(([^)]*)\)/i.exec(body);
    expect(m).not.toBeNull();
    const group = m?.[1];
    expect(group).toBeDefined();
    const kinds = [...(group ?? '').matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!);
    expect(kinds).toEqual(['demo_seed', 'sandbox_clone', 'sandbox_purge', 'eor_approval']);
  });

  it('demo_start and demo_reset never delete and never enable sandbox_purge; demo_reset clones through app.clone_template_into_sandbox', () => {
    const m28 = migration('0028');
    for (const fn of ['public.demo_start', 'public.demo_reset']) {
      const body = functionBody(m28, fn);
      expect(body, fn).not.toMatch(/enable_exception\s*\(\s*'sandbox_purge'/i);
      expect(body, fn).not.toMatch(/delete\s+from/i);
      expect(body, fn).toMatch(/app\.clone_template_into_sandbox\s*\(/);
    }
    expect(functionBody(m28, 'public.demo_reset')).toMatch(/retired_at\s*=\s*now\(\)/i);
  });

  it('the only migration function that enables sandbox_purge is private.process_due_sandboxes', () => {
    for (const m of migrations) {
      if (/enable_exception\s*\(\s*'sandbox_purge'/i.test(m.sql)) {
        expect(m.file).toBe('0019_cleanup_catalogues.sql');
        expect(functionBody(m.sql, 'private.process_due_sandboxes')).toMatch(/enable_exception\s*\(\s*'sandbox_purge'/i);
      }
    }
  });

  it('app.clone_template_into_sandbox has no API or service_role grant', () => {
    const m28 = migration('0028');
    expect(m28).toMatch(/revoke\s+all\s+on\s+function\s+app\.clone_template_into_sandbox\(uuid\)\s+from\s+public,\s*anon,\s*authenticated,\s*service_role/i);
    expect(m28).not.toMatch(/grant\s+execute\s+on\s+function\s+app\.clone_template_into_sandbox/i);
  });
});

describe('KH-3 / KH-4: retirement instead of user deletion', () => {
  it('the unique owner index on demo_sandboxes is partial (where retired_at is null)', () => {
    expect(migration('0002')).toMatch(
      /create\s+unique\s+index\s+demo_one_active_per_owner\s+on\s+public\.demo_sandboxes\s*\(\s*owner_id\s*\)\s*where\s+retired_at\s+is\s+null/i,
    );
    expect(migration('0002')).toMatch(/retired_at\s+timestamptz\s+null/i);
  });

  it('every active-sandbox check also requires retired_at is null', () => {
    expect(functionBody(migration('0004'), 'app.require_demo_operator')).toMatch(/retired_at\s+is\s+null/i);
    expect(functionBody(migration('0005'), 'app.owns_active_sandbox')).toMatch(/retired_at\s+is\s+null/i);
    expect(migration('0005')).toMatch(/create\s+policy\s+demo_sandboxes_select_own[\s\S]*?retired_at\s+is\s+null/i);
    const start = functionBody(migration('0028'), 'public.demo_start');
    expect(start).toMatch(/retired_at\s+is\s+null\s+and\s+expires_at\s*>\s*now\(\)/i);
    expect(start).toMatch(/expires_at\s*>\s*now\(\)\s+and\s+retired_at\s+is\s+null/i);
  });

  it('process_due_sandboxes selects expired or retired sandboxes and keeps owners with an active sandbox', () => {
    const body = functionBody(migration('0019'), 'private.process_due_sandboxes');
    expect(body).toMatch(/expires_at\s*<=\s*now\(\)\s+or\s+s\.retired_at\s+is\s+not\s+null/i);
    expect(body).toMatch(/not\s+exists[\s\S]*?retired_at\s+is\s+null[\s\S]*?sandbox_cleanup_queue/i);
    expect(functionBody(migration('0019'), 'private.list_expired_anonymous_users')).toMatch(/not\s+exists[\s\S]*?retired_at\s+is\s+null/i);
  });
});
