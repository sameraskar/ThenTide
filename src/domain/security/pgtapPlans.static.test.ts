// src/domain/security/pgtapPlans.static.test.ts
// Static check (no database, no SQL execution): for every supabase/tests/database/*.sql the number given to plan(n) must equal the number of pgTAP
// assertion calls in the file. Comments and string literals (including $$ ... $$ arguments of throws_ok etc.) are blanked first; the bodies of
// CREATE FUNCTION ... AS $tag$ ... $tag$ and DO $$ ... $$ blocks are kept as code, so `return next is(...)` inside helper functions is counted.
// Built-in PostgreSQL functions such as row_security_active() and has_function_privilege() are not pgTAP assertions and are not counted:
// they emit no TAP line. A plan() that disagrees with this count makes pgTAP report a wrong plan when the suite is eventually run.
//
// Table-driven constructs emit several TAP lines per call site. Each such file must be listed in TABLE_DRIVEN_EXTRA below with the extra lines and the
// reason; the expected plan is `calls + extra`. A stale entry (file missing, or extra = 0) fails the test.

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const testsDir = path.resolve(process.cwd(), 'supabase/tests/database');

/**
 * file -> extra TAP lines beyond one per call site, with the reason.
 * Currently empty: no file uses unnest/loop/`return next` driven assertions. Add an entry here (and document it) before introducing one.
 */
export const TABLE_DRIVEN_EXTRA: Record<string, { extra: number; reason: string }> = {};

const ASSERTIONS = [
  'ok', 'is', 'isnt', 'matches', 'doesnt_match', 'alike', 'unalike', 'ialike', 'unialike', 'cmp_ok', 'isa_ok', 'is_empty', 'isnt_empty',
  'pass', 'fail', 'skip', 'todo_start', 'results_eq', 'results_ne', 'set_eq', 'set_ne', 'bag_eq', 'bag_ne', 'set_has', 'set_hasnt', 'bag_has',
  'bag_hasnt', 'row_eq', 'throws_ok', 'throws_like', 'throws_ilike', 'throws_matching', 'throws_imatching', 'lives_ok', 'performs_ok',
  'performs_within', 'can', 'can_ok', 'is_aggregate', 'isnt_aggregate', 'is_definer', 'isnt_definer', 'is_strict', 'isnt_strict',
  'is_normal_function', 'isnt_normal_function', 'is_window', 'isnt_window', 'is_procedure', 'isnt_procedure', 'function_returns', 'function_lang_is',
  'volatility_is', 'function_privs_are', 'table_privs_are', 'schema_privs_are', 'sequence_privs_are', 'column_privs_are', 'database_privs_are',
  'domain_privs_are', 'fdw_privs_are', 'language_privs_are', 'server_privs_are', 'tablespace_privs_are', 'any_column_privs_are',
  'any_column_privs_are', 'policy_cmd_is', 'policy_roles_are', 'policies_are', 'tables_are', 'views_are', 'functions_are', 'schemas_are',
  'sequences_are', 'indexes_are', 'triggers_are', 'columns_are', 'roles_are', 'users_are', 'groups_are', 'types_are', 'domains_are', 'enums_are',
  'extensions_are', 'languages_are', 'opclasses_are', 'operators_are', 'rules_are', 'casts_are', 'materialized_views_are', 'foreign_tables_are',
  'partitions_are', 'tablespaces_are', 'check_test', 'col_is_pk', 'col_isnt_pk', 'col_is_fk', 'col_isnt_fk', 'col_is_unique', 'col_has_check',
  'col_has_default', 'col_hasnt_default', 'col_not_null', 'col_is_null', 'col_type_is', 'col_default_is', 'col_is_null', 'fk_ok', 'index_is_unique',
  'index_is_primary', 'index_is_type', 'index_is_partial', 'is_indexed', 'is_clustered', 'is_partitioned', 'isnt_partitioned', 'is_member_of',
  'is_superuser', 'isnt_superuser', 'is_empty', 'enum_has_labels', 'trigger_is', 'is_ancestor_of', 'is_parent_of', 'is_descendent_of',
  'is_peer_of', 'is_child_of', 'is_strict', 'rule_is_instead', 'rule_is_on', 'is_encoding', 'collation_is', 'db_owner_is', 'table_owner_is',
  'schema_owner_is', 'function_owner_is', 'view_owner_is', 'sequence_owner_is', 'index_owner_is', 'type_owner_is', 'language_owner_is',
  'relation_owner_is', 'tablespace_owner_is', 'has_check', 'has_pk', 'hasnt_pk', 'has_fk', 'hasnt_fk', 'has_unique', 'has_inherited_tables',
  'hasnt_inherited_tables', 'has_leftmost_prefix',
].filter((v, i, a) => a.indexOf(v) === i);

// has_* / hasnt_* objects are matched by pattern (has_table, has_column, has_function, has_policy, has_index, has_trigger, hasnt_type, ...).
// Excluded: has_function_privilege, has_table_privilege, ... (PostgreSQL built-ins that return boolean and are not TAP assertions).
const HAS_PATTERN = '(?:has|hasnt)_(?!\\w*_privilege\\b)[a-z_]+';

const CALL_RE = new RegExp(`(?<![\\w.$"])(${ASSERTIONS.join('|')}|${HAS_PATTERN})\\(`, 'gi');

/** Blanks comments and string literals; keeps function and DO bodies as code. */
export function sanitize(sql: string): string {
  let out = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    const c2 = sql[i + 1];
    if (c === '-' && c2 === '-') {
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && c2 === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      out += ' ';
      continue;
    }
    if (c === "'") {
      i++;
      while (i < n) {
        if (sql[i] === "'" && sql[i + 1] === "'") i += 2;
        else if (sql[i] === "'") break;
        else i++;
      }
      i++;
      out += "''";
      continue;
    }
    if (c === '"') {
      const end = sql.indexOf('"', i + 1);
      i = end < 0 ? n : end + 1;
      out += '"q"';
      continue;
    }
    if (c === '$') {
      const m = /^\$([A-Za-z_]\w*)?\$/.exec(sql.slice(i, i + 64));
      if (m && !/[\w]$/.test(out)) {
        const tag = m[0];
        const end = sql.indexOf(tag, i + tag.length);
        const body = sql.slice(i + tag.length, end < 0 ? n : end);
        const asCode = /\b(?:as|do)\s*$/i.test(out);
        out += asCode ? ` ${sanitize(body)} ` : "''";
        i = end < 0 ? n : end + tag.length;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

export function countAssertions(sql: string): number {
  return [...sanitize(sql).matchAll(CALL_RE)].length;
}

export function declaredPlan(sql: string): number | null {
  const m = /\bplan\s*\(\s*(\d+)\s*\)/i.exec(sanitize(sql));
  return m ? Number(m[1]) : null;
}

const files = fs.readdirSync(testsDir).filter((f) => f.endsWith('.sql')).sort();

describe('pgTAP plan(n) equals the number of assertions (static, nothing executed)', () => {
  it('finds the database test files', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  for (const file of files) {
    it(`${file}: plan(n) = assertion calls + documented table-driven extra`, () => {
      const sql = fs.readFileSync(path.join(testsDir, file), 'utf-8');
      const plan = declaredPlan(sql);
      expect(plan, `${file} has no plan(n)`).not.toBeNull();
      const extra = TABLE_DRIVEN_EXTRA[file]?.extra ?? 0;
      expect(countAssertions(sql) + extra, `${file}: plan(${plan}) vs counted calls + extra`).toBe(plan);
    });
  }

  it('the adjustment map has no stale entries', () => {
    for (const [file, entry] of Object.entries(TABLE_DRIVEN_EXTRA)) {
      expect(files, `${file} does not exist`).toContain(file);
      expect(entry.extra, `${file} extra must be non-zero`).not.toBe(0);
      expect(entry.reason.length, `${file} needs a reason`).toBeGreaterThan(10);
    }
  });

  describe('counter self-checks', () => {
    it('ignores comments, strings, built-ins and dollar-quoted arguments', () => {
      const sql = `-- select ok(true);\nselect 'is(1)'; select row_security_active('x'); select has_function_privilege('a','b','EXECUTE');\nselect throws_ok($$select ok(1)$$, '42501');`;
      expect(countAssertions(sql)).toBe(1);
    });
    it('counts return next inside function bodies and has_*/hasnt_* calls', () => {
      const sql = `create function f() returns setof text language plpgsql as $f$ begin return next is(1,1,'a'); return next pass('b'); end $f$;\nselect has_table('t'); select hasnt_column('t','c'); select finish();`;
      expect(countAssertions(sql)).toBe(4);
    });
  });
});
