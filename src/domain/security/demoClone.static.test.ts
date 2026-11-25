// src/domain/security/demoClone.static.test.ts
// Static regression test for follow-up KH-9 / KH-10 (2026-11-22): the demo template clone and its seed use only columns that exist, and no migration tests a
// non-existent demo_sandboxes column. Reads supabase/migrations and supabase/seed only (no database). SQL comments are stripped before matching.
// Requirements: 20.6, 20.7, 20.8, 20.16, 23.50.

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = process.cwd();
const migrationsDir = path.resolve(root, 'supabase/migrations');
const templateSeed = path.resolve(root, 'supabase/seed/template.sql');

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

const migrations = fs
  .readdirSync(migrationsDir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f))
  .sort()
  .map((file) => ({ file, sql: stripSqlComments(fs.readFileSync(path.join(migrationsDir, file), 'utf-8')) }));

interface TableInfo {
  columns: Set<string>;
  required: Set<string>; // not null, no default, not generated
  types: Map<string, string>; // column -> declared type, lower case, schema-qualified when given (KH-12)
}

/** Index of the parenthesis closing the one opened at `open`. */
function matchParen(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  throw new Error('unbalanced parenthesis');
}

function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

function buildTableMap(): Map<string, TableInfo> {
  const map = new Map<string, TableInfo>();
  const createRe = /create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)\s*\(/gi;
  for (const m of migrations) {
    let match: RegExpExecArray | null;
    while ((match = createRe.exec(m.sql)) !== null) {
      const tableName = match[1];
      if (!tableName) continue;
      const open = match.index + match[0].length - 1;
      const close = matchParen(m.sql, open);
      const info: TableInfo = map.get(tableName) ?? { columns: new Set(), required: new Set(), types: new Map() };
      for (const raw of splitTopLevel(m.sql.slice(open + 1, close))) {
        const item = raw.trim();
        if (!item || /^(constraint|primary|foreign|unique|check|like|exclude)\b/i.test(item)) continue;
        const nameMatch = /^"?(\w+)"?/.exec(item);
        if (!nameMatch || !nameMatch[1]) continue;
        const name = nameMatch[1];
        info.columns.add(name);
        const declared = /^"?\w+"?\s+((?:\w+\.)?\w+)/.exec(item);
        if (declared && declared[1]) info.types.set(name, declared[1].toLowerCase());
        if (/\bnot\s+null\b/i.test(item) && !/\bdefault\b/i.test(item) && !/\bgenerated\b/i.test(item)) info.required.add(name);
      }
      map.set(tableName, info);
    }
    // alter table public.X add column ...
    for (const stmt of m.sql.split(';')) {
      const alter = /alter\s+table\s+(?:only\s+)?public\.(\w+)\s+add\s+column/i.exec(stmt);
      if (!alter || !alter[1]) continue;
      const info = map.get(alter[1]);
      if (!info) continue;
      for (const col of stmt.matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?"?(\w+)"?([^,]*)/gi)) {
        if (!col[1] || !col[2]) continue;
        info.columns.add(col[1]);
        const declared = /^\s*((?:\w+\.)?\w+)/.exec(col[2]);
        if (declared && declared[1]) info.types.set(col[1], declared[1].toLowerCase());
        if (/\bnot\s+null\b/i.test(col[2]) && !/\bdefault\b/i.test(col[2])) info.required.add(col[1]);
      }
    }
  }
  return map;
}

const tables = buildTableMap();

interface InsertStmt {
  table: string;
  columns: string[];
}

function insertsOf(sql: string): InsertStmt[] {
  const out: InsertStmt[] = [];
  const re = /insert\s+into\s+public\.(\w+)\s*\(([^)]*)\)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    if (m[1] && m[2]) {
      out.push({
        table: m[1],
        columns: m[2]
          .split(',')
          .map((c) => c.trim().replace(/"/g, ''))
          .filter(Boolean),
      });
    }
  }
  return out;
}

/** Body between the dollar quotes of the named function (last definition in the SQL). */
function functionBody(sql: string, qualifiedName: string): string {
  const escaped = qualifiedName.replace(/\./g, '\\.');
  const re = new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+${escaped}\\s*\\([\\s\\S]*?\\bas\\s+\\$\\$([\\s\\S]*?)\\$\\$`, 'gi');
  let last: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) last = m;
  if (!last || !last[1]) throw new Error(`function ${qualifiedName} not found`);
  return last[1];
}

const migration0028 = migrations.find((m) => m.file.startsWith('0028'))!.sql;
const cloneBody = functionBody(migration0028, 'app.clone_template_into_sandbox');
const seedSql = stripSqlComments(fs.readFileSync(templateSeed, 'utf-8'));

function checkInserts(label: string, inserts: InsertStmt[]): void {
  expect(inserts.length, `${label}: no insert statements parsed`).toBeGreaterThan(0);
  for (const ins of inserts) {
    const info = tables.get(ins.table);
    expect(info, `${label}: table public.${ins.table} is not created by any migration`).toBeDefined();
    for (const col of ins.columns) {
      expect(info!.columns.has(col), `${label}: public.${ins.table}.${col} does not exist`).toBe(true);
    }
    const missing = [...info!.required].filter((c) => !ins.columns.includes(c));
    expect(missing, `${label}: insert into public.${ins.table} omits NOT NULL columns without default`).toEqual([]);
  }
}

describe('table map built from migrations 0002 to 0029', () => {
  it('knows the real contract version and acceptance keys (and not the invented columns)', () => {
    const cv = tables.get('capsule_contract_versions')!;
    expect([...cv.columns]).toEqual(expect.arrayContaining(['capsule_id', 'version_no', 'canonical_text', 'canonical_sha256']));
    for (const bad of ['id', 'version_number', 'terms_text', 'sealing_horizon']) expect(cv.columns.has(bad)).toBe(false);
    const ca = tables.get('contract_acceptances')!;
    expect(ca.columns.has('version_no')).toBe(true);
    expect(ca.columns.has('contract_version_id')).toBe(false);
    expect(tables.get('capsule_members')!.columns.has('is_accepted')).toBe(false);
    expect(tables.get('demo_sandboxes')!.columns.has('retired_at')).toBe(true);
  });
});

describe('KH-9: clone function and template seed use real columns', () => {
  it('every INSERT column list in app.clone_template_into_sandbox matches the table definition and covers the required columns', () => {
    const inserts = insertsOf(cloneBody);
    checkInserts('app.clone_template_into_sandbox', inserts);
    expect(inserts.map((i) => i.table)).toEqual([
      'events',
      'event_records',
      'capsules',
      'capsule_contract_versions',
      'contract_acceptances',
      'invitations',
      'capsule_members',
      'capsule_roster_snapshots',
      'early_open_requests',
      'early_open_votes',
      'capsule_contributions',
      'contribution_payloads',
      'contribution_reflections',
      'then_now_presentations',
    ]);
  });

  it('every other INSERT in 0028 (demo_start, demo_reset, simulated actions) matches the table definition', () => {
    checkInserts('0028_demo_sandbox_rpcs.sql', insertsOf(migration0028));
  });

  it('every INSERT column list in supabase/seed/template.sql matches the table definition and covers the required columns', () => {
    checkInserts('supabase/seed/template.sql', insertsOf(seedSql));
  });

  it('the clone sets demo_scope = sandbox and the new sandbox id on every cloned table', () => {
    const stmts = cloneBody.split(/insert\s+into\s+public\./i).slice(1);
    expect(stmts.length).toBe(14);
    for (const s of stmts) {
      const head = s.slice(0, s.indexOf(';'));
      expect(head, head.slice(0, 40)).toMatch(/'sandbox'::app\.demo_scope\s*,\s*p_sandbox_id/);
    }
  });

  it('the clone runs inside the sandbox_clone token window and the template seed inside the demo_seed token window', () => {
    const enable = cloneBody.indexOf("enable_exception('sandbox_clone', p_sandbox_id)");
    const disable = cloneBody.indexOf("disable_exception('sandbox_clone', p_sandbox_id)");
    const firstInsert = cloneBody.search(/insert\s+into\s+public\./i);
    const lastInsert = cloneBody.lastIndexOf('insert into public.');
    expect(enable).toBeGreaterThan(-1);
    expect(enable).toBeLessThan(firstInsert);
    expect(disable).toBeGreaterThan(lastInsert);
    const seedEnable = seedSql.indexOf("enable_exception('demo_seed')");
    expect(seedEnable).toBeGreaterThan(-1);
    expect(seedEnable).toBeLessThan(seedSql.search(/insert\s+into\s+public\./i));
    expect(seedSql.indexOf("disable_exception('demo_seed')")).toBeGreaterThan(seedSql.lastIndexOf('insert into public.'));
  });

  it('template rows are written with demo_scope template and never with a sandbox id', () => {
    expect(seedSql).not.toMatch(/'sandbox'/);
    expect(seedSql).not.toMatch(/\bsandbox_id\b/);
    expect(seedSql).toMatch(/'template'/);
  });

  it('the clone helpers and the clone function have no API or service_role grant', () => {
    for (const sig of ['app.clone_id(uuid, uuid)', 'app.clone_user_id(uuid, uuid, uuid)', 'app.clone_event_id(uuid, uuid)', 'app.clone_template_into_sandbox(uuid)']) {
      const escaped = sig.replace(/[.()]/g, '\\$&');
      expect(migration0028, sig).toMatch(new RegExp(`revoke\\s+all\\s+on\\s+function\\s+${escaped}\\s+from\\s+public,\\s*anon,\\s*authenticated,\\s*service_role`, 'i'));
      expect(migration0028, sig).not.toMatch(new RegExp(`grant\\s+execute\\s+on\\s+function\\s+${escaped}`, 'i'));
    }
  });
});

describe('KH-10: demo_sandboxes predicates use real columns', () => {
  it('no migration references demo_sandboxes.status', () => {
    for (const m of migrations) {
      expect(m.sql, m.file).not.toMatch(/demo_sandboxes\s*\.\s*status\b/i);
    }
  });

  it('every column read through an alias of public.demo_sandboxes exists', () => {
    const cols = tables.get('demo_sandboxes')!.columns;
    const keywords = new Set(['where', 'on', 'for', 'set', 'join', 'left', 'right', 'inner', 'cross', 'group', 'order', 'limit', 'using', 'into', 'values', 'from']);
    let checked = 0;
    for (const m of migrations) {
      for (const stmt of m.sql.split(';')) {
        const aliasRe = /(?:from|join)\s+public\.demo_sandboxes\s+(?:as\s+)?(\w+)/gi;
        let a: RegExpExecArray | null;
        while ((a = aliasRe.exec(stmt)) !== null) {
          const alias = a[1];
          if (!alias || keywords.has(alias.toLowerCase())) continue;
          for (const ref of stmt.matchAll(new RegExp(`\\b${alias}\\.(\\w+)`, 'g'))) {
            if (!ref[1]) continue;
            checked++;
            expect(cols.has(ref[1]), `${m.file}: ${alias}.${ref[1]} is not a demo_sandboxes column`).toBe(true);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('no policy or function compares against a sandbox status, state or deleted_at', () => {
    for (const m of migrations) {
      expect(m.sql, m.file).not.toMatch(/demo_sandboxes[^;]*\b(?:status|deleted_at)\s*=\s*'active'/i);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// KH-12 (2026-11-22): executable column and enum check over every supabase/seed/*.sql and supabase/tests/database/*.sql file. Reads files only (no database, no SQL execution).
//   (1) every `insert into public.<t> (cols)` names real columns of <t> (tables of migrations 0002 to 0029);
//   (2) every 'label'::app.<enum> cast, every array['a','b']::app.<enum>[] cast, and every plain string literal that a VALUES tuple of an insert assigns to an app.<enum> column
//       is a label of that enum (0001);
//   (3) seed inserts supply every NOT NULL column that has no default;
//   (4) the shared personas of showcase.sql and template.sql are identical, and the showcase keeps the content Req 20.1 to 20.3 and 22.3 require.
// Only `insert ... values` forms with a column list are parsed; `insert ... select`, inserts without a column list and inserts into other schemas (auth, private, pg_temp) are skipped.
// ---------------------------------------------------------------------------------------------------------------------------------------------------
const seedDir = path.resolve(root, 'supabase/seed');
const pgTapDir = path.resolve(root, 'supabase/tests/database');

interface Allowed {
  file: string;
  detail: string;
  reason: string;
}
// Allow-list: only with a reason; an entry that no longer matches a finding fails the test.
const ALLOW: Allowed[] = [];

function sqlFiles(dir: string): Array<{ rel: string; sql: string; isSeed: boolean }> {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => ({ rel: path.relative(root, path.join(dir, f)).replace(/\\/g, '/'), sql: stripSqlComments(fs.readFileSync(path.join(dir, f), 'utf-8')), isSeed: dir === seedDir }));
}

function enumMap(): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const m of migrations) {
    for (const e of m.sql.matchAll(/create\s+type\s+app\.(\w+)\s+as\s+enum\s*\(([^)]*)\)/gi)) {
      if (!e[1] || !e[2]) continue;
      map.set(e[1], new Set([...e[2].matchAll(/'([^']*)'/g)].map((v) => v[1] ?? '')));
    }
  }
  return map;
}
const enums = enumMap();
const compositeTypes = new Set(migrations.flatMap((m) => [...m.sql.matchAll(/create\s+type\s+app\.(\w+)\s+as\s*\(/gi)].map((c) => c[1] ?? '')));

/** Index just after the string literal that starts at `i` (doubled quotes are escapes). */
function afterString(s: string, i: number): number {
  let j = i + 1;
  while (j < s.length) {
    if (s[j] === "'") {
      if (s[j + 1] === "'") j += 2;
      else return j + 1;
    } else j++;
  }
  return s.length;
}
/** Quote-aware: index of the parenthesis closing the one at `open`. */
function matchParenQ(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "'") i = afterString(s, i) - 1;
    else if (s[i] === '(') depth++;
    else if (s[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
/** Quote-aware split on top-level commas (parentheses and brackets nest). */
function splitTopQ(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'") {
      const end = afterString(s, i);
      cur += s.slice(i, end);
      i = end - 1;
      continue;
    }
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else if (ch) cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

interface ParsedInsert {
  table: string;
  columns: string[];
  rows: string[][]; // VALUES tuples (raw expressions); empty for non-VALUES inserts
  nested: boolean; // the statement sits inside a quoted string (doubled quotes): tuple and literal checks are skipped, column names are still checked
  index: number;
}
function parseInserts(sql: string): ParsedInsert[] {
  const out: ParsedInsert[] = [];
  const re = /insert\s+into\s+public\.(\w+)\s*\(([^)]*)\)\s*/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    if (!m[1] || !m[2]) continue;
    const columns = m[2]
      .split(',')
      .map((c) => c.trim().replace(/"/g, ''))
      .filter(Boolean);
    const rows: string[][] = [];
    let nested = false;
    let pos = m.index + m[0].length;
    if (/^values\b/i.test(sql.slice(pos))) {
      pos += 6;
      for (;;) {
        while (/\s/.test(sql[pos] ?? '')) pos++;
        if (sql[pos] !== '(') break;
        const close = matchParenQ(sql, pos);
        if (close < 0) break;
        if (sql.slice(pos, close).includes("''")) nested = true;
        rows.push(splitTopQ(sql.slice(pos + 1, close)));
        pos = close + 1;
        while (/\s/.test(sql[pos] ?? '')) pos++;
        if (sql[pos] === ',') pos++;
        else break;
      }
    }
    out.push({ table: m[1], columns, rows, nested, index: m.index });
  }
  return out;
}
const lineAt = (sql: string, index: number): number => sql.slice(0, index).split('\n').length;

interface Finding {
  file: string;
  line: number;
  detail: string;
}
function auditFile(file: { rel: string; sql: string; isSeed: boolean }): Finding[] {
  const found: Finding[] = [];
  const add = (index: number, detail: string) => found.push({ file: file.rel, line: lineAt(file.sql, index), detail });
  for (const ins of parseInserts(file.sql)) {
    const info = tables.get(ins.table);
    if (!info) {
      add(ins.index, `insert into public.${ins.table}: table is not created by any migration`);
      continue;
    }
    for (const col of ins.columns) if (!info.columns.has(col)) add(ins.index, `public.${ins.table}.${col} does not exist`);
    if (file.isSeed) {
      const missing = [...info.required].filter((c) => !ins.columns.includes(c));
      if (missing.length > 0) add(ins.index, `insert into public.${ins.table} omits NOT NULL columns without default: ${missing.join(', ')}`);
    }
    for (const row of ins.nested ? [] : ins.rows) {
      if (row.length !== ins.columns.length) {
        add(ins.index, `insert into public.${ins.table}: a VALUES tuple has ${row.length} values for ${ins.columns.length} columns`);
        continue;
      }
      row.forEach((expr, i) => {
        const colName = ins.columns[i];
        if (!colName) return;
        const literal = /^\s*'((?:[^']|'')*)'\s*$/.exec(expr);
        const type = info.types.get(colName);
        if (!literal || !literal[1] || !type || !type.startsWith('app.')) return;
        const labels = enums.get(type.slice(4));
        if (!labels) return;
        // an array column takes a literal such as '{text,photo}'; a scalar column takes a single label
        const values = /^\{.*\}$/.test(literal[1]) ? literal[1].slice(1, -1).split(',').map((v) => v.trim().replace(/^\"|\"$/g, '')).filter(Boolean) : [literal[1]];
        for (const v of values) if (!labels.has(v)) add(ins.index, `public.${ins.table}.${colName}: '${v}' is not a label of ${type}`);
      });
    }
  }
  // 'label'::app.enum (top level) and ''label''::app.enum (the same cast inside a quoted dynamic statement); an empty label is a quoting artefact of the regex, not a cast
  for (const c of file.sql.matchAll(/(?<!')'([^']+)'\s*::\s*app\.(\w+)\b(?!\s*\[)|(?<!')''([^']+)''\s*::\s*app\.(\w+)\b(?!\s*\[)/g)) {
    const label = c[1] ?? c[3];
    const type = c[2] ?? c[4];
    if (!type || !label) continue;
    const labels = enums.get(type);
    if (labels && !labels.has(label)) add(c.index, `'${label}'::app.${type} is not a label of app.${type}`);
  }
  // a cast to a type that no migration creates (for example ::public.contract_visibility)
  for (const c of file.sql.matchAll(/::\s*(app|public)\.(\w+)\b/g)) {
    if (!c[1] || !c[2]) continue;
    const known = c[1] === 'app' ? enums.has(c[2]) || compositeTypes.has(c[2]) : tables.has(c[2]);
    if (!known) add(c.index, `::${c[1]}.${c[2]} is not a type created by any migration`);
  }
  for (const a of file.sql.matchAll(/array\s*\[([^\]]*)\]\s*::\s*app\.(\w+)\s*\[\s*\]/gi)) {
    if (!a[1] || !a[2]) continue;
    const labels = enums.get(a[2]);
    if (!labels) continue;
    for (const v of a[1].matchAll(/'([^']*)'/g)) {
      if (v[1] && !labels.has(v[1])) add(a.index, `array label '${v[1]}' is not a label of app.${a[2]}`);
    }
  }
  return found;
}

const auditedFiles = [...sqlFiles(seedDir), ...sqlFiles(pgTapDir)];
const findings = auditedFiles.flatMap(auditFile);
const allowKey = (file: string, detail: string) => `${file}|${detail}`;
const allowed = new Map(ALLOW.map((a) => [allowKey(a.file, a.detail), a]));

describe('KH-12: seeds and pgTAP fixtures use real columns and enum labels', () => {
  it('audits every seed and every pgTAP file', () => {
    expect(sqlFiles(seedDir).map((f) => path.basename(f.rel))).toEqual(['events.sql', 'showcase.sql', 'template.sql']);
    expect(sqlFiles(pgTapDir).length).toBeGreaterThanOrEqual(25);
    const parsed = auditedFiles.reduce((n, f) => n + parseInserts(f.sql).length, 0);
    expect(parsed).toBeGreaterThan(60);
  });

  it('no seed or pgTAP insert names a missing column or table, a wrong enum label, a short tuple, or omits a required seed column', () => {
    const unlisted = findings.filter((f) => !allowed.has(allowKey(f.file, f.detail)));
    expect(unlisted.map((f) => `${f.file}:${f.line} ${f.detail}`)).toEqual([]);
  });

  it('has no stale allow-list entry and every entry has a reason', () => {
    const keys = new Set(findings.map((f) => allowKey(f.file, f.detail)));
    for (const a of ALLOW) {
      expect(a.reason.length, a.detail).toBeGreaterThan(10);
      expect(keys.has(allowKey(a.file, a.detail)), `stale allow-list entry ${a.file} ${a.detail}`).toBe(true);
    }
  });

  it('negative controls: the audit flags a bad column, a bad enum label, a bad cast, a bad array label and a missing required column', () => {
    const probe = (sql: string, isSeed = true) => auditFile({ rel: 'probe.sql', sql, isSeed }).map((f) => f.detail).join('\n');
    expect(probe("insert into public.contribution_payloads (contribution_id, text_content) values (1, 'x');")).toMatch(/contribution_payloads\.text_content does not exist/);
    expect(probe("insert into public.early_open_votes (request_id, capsule_id, voter_id, decision) values (1, 2, 3, 'YES');")).toMatch(/decision: 'YES' is not a label of app\.vote_decision/);
    expect(probe("select 'Science'::app.event_category;")).toMatch(/'Science'::app\.event_category is not a label/);
    expect(probe("select array['text','audio']::app.contribution_type[];")).toMatch(/array label 'audio'/);
    expect(probe("insert into public.capsules (id, kind) values (1, 'group');")).toMatch(/omits NOT NULL columns without default: .*title/);
    expect(probe("insert into public.capsules (id, kind) values (1, 'group');", false)).not.toMatch(/omits NOT NULL/);
    expect(probe("insert into public.no_such_table (a) values (1);")).toMatch(/table is not created by any migration/);
    expect(probe("select 'P1Y'::public.opening_horizon;")).toMatch(/::public\.opening_horizon is not a type created by any migration/);
    expect(probe("select '{text,audio}'::text; insert into public.capsule_contract_versions (capsule_id, allowed_types) values (1, '{text,audio}');", false)).toMatch(/allowed_types: 'audio' is not a label/);
    expect(probe("select 'x'::text; select 'sports'::app.event_category, ''prediction''::app.event_record_kind;")).toBe('');
    expect(probe("insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope) values (1, 2, 1, now(), true, 'showcase');")).toBe('');
  });
});

describe('KH-12: showcase.sql content and consistency with template.sql', () => {
  const showcase = stripSqlComments(fs.readFileSync(path.join(seedDir, 'showcase.sql'), 'utf-8'));
  const template = stripSqlComments(fs.readFileSync(templateSeed, 'utf-8'));
  const personaRows = (sql: string): string[] => {
    const profiles = parseInserts(sql).filter((i) => i.table === 'profiles');
    const out: string[] = [];
    for (const ins of profiles) {
      for (const row of ins.rows) {
        const rec = Object.fromEntries(ins.columns.map((c, i) => [c, (row[i] ?? '').trim()]));
        if (rec.demo_scope === "'showcase'") out.push(`${rec.id}|${rec.kind}|${rec.handle}|${rec.display_name}|${rec.bio}`);
      }
    }
    return out;
  };

  it('both seeds define the same three persona profiles (same ids, kind demo_persona, handles, names, bios) in scope showcase', () => {
    const a = personaRows(showcase);
    const b = personaRows(template);
    expect(a.length).toBeGreaterThanOrEqual(3);
    expect(a).toEqual(b);
    expect(a.every((r) => r.includes("'demo_persona'"))).toBe(true);
    const handles = a.map((r) => r.split('|')[2] ?? '');
    expect(new Set(handles).size).toBe(handles.length);
    for (const h of handles) expect(h.replace(/'/g, '')).toMatch(/^[a-z0-9_]{3,30}$/);
    for (const id of ['00000000-0000-0000-0001-000000000001', '00000000-0000-0000-0001-000000000002', '00000000-0000-0000-0001-000000000003']) {
      expect(showcase).toContain(`'${id}'::uuid`);
      expect(template).toContain(`'${id}'::uuid`);
    }
  });

  it('the showcase has the Req 20.1 content: two labelled snapshots of one group capsule, a canonical contract, 3 members and 3 roster rows per snapshot, an early-open request with a vote, an event with three record kinds, a presentation with 2 perspectives and 3 annual items', () => {
    const inserts = parseInserts(showcase);
    const rowsOf = (t: string) => inserts.filter((i) => i.table === t).reduce((n, i) => n + i.rows.length, 0);
    expect(rowsOf('capsules')).toBe(3); // Before opening, After opening, annual
    expect(showcase).toMatch(/'SEALED'[^;]*'Before opening'/);
    expect(showcase).toMatch(/'OPENED'[^;]*'After opening'/);
    expect(showcase.match(/showcase_group_key/g)!.length).toBe(2); // the two group snapshots share the key; the annual capsule has none
    expect(rowsOf('capsule_contract_versions')).toBe(2);
    expect(showcase).toMatch(/app\.contract_canonical_text\(/);
    expect(showcase).toMatch(/sha256\(convert_to\(v_contract_text, 'UTF8'\)\)/);
    expect(rowsOf('capsule_members')).toBe(6);
    expect(rowsOf('capsule_roster_snapshots')).toBe(6);
    expect(rowsOf('contract_acceptances')).toBe(6);
    expect(rowsOf('early_open_requests')).toBe(1);
    expect(rowsOf('early_open_votes')).toBeGreaterThanOrEqual(1);
    expect(rowsOf('events')).toBe(1);
    expect(showcase).toMatch(/snapshot_phase, snapshot_label/);
    const records = inserts.find((i) => i.table === 'event_records')!;
    const kindIdx = records.columns.indexOf('kind');
    const kinds = records.rows.map((r) => (r[kindIdx] ?? '').trim());
    expect(kinds).toEqual(["'prediction'", "'live_experience'", "'event_reflection'"]);
    const phaseIdx = records.columns.indexOf('snapshot_phase');
    const phases = records.rows.map((r) => (r[phaseIdx] ?? '').trim());
    expect(phases).toEqual(["'BEFORE'", "'DURING'", "'AFTER'"]);
    expect(rowsOf('then_now_presentations')).toBe(1);
    expect((showcase.match(/jsonb_build_object\('sourceRef'/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(showcase).toMatch(/true, 'showcase'\s*\)\s*on conflict \(id\)/); // is_demo_content = true on the presentation
    expect(rowsOf('annual_records')).toBe(1);
    expect(rowsOf('annual_record_items')).toBeGreaterThanOrEqual(3);
  });

  it('the showcase writes only showcase-scope rows, never a sandbox id, and runs inside the demo_seed token window', () => {
    expect(showcase).not.toMatch(/\bsandbox_id\b/);
    expect(showcase).not.toMatch(/'(?:template|sandbox|none)'/);
    const enable = showcase.indexOf("enable_exception('demo_seed')");
    expect(enable).toBeGreaterThan(-1);
    expect(enable).toBeLessThan(showcase.search(/insert\s+into\s+public\./i));
    expect(showcase.indexOf("disable_exception('demo_seed')")).toBeGreaterThan(showcase.lastIndexOf('insert into public.'));
  });

  it('the sealed and opened snapshots use the roster rules: frozen_at = sealed_at, opens_at = sealed_at + P6M, children inserted after their parent capsule', () => {
    expect(showcase).toMatch(/v_sealed_at timestamptz := '2026-04-01T12:00:00Z'/);
    expect(showcase).toMatch(/v_opens_at timestamptz := '2026-10-01T12:00:00Z'/);
    const snaps = parseInserts(showcase).find((i) => i.table === 'capsule_roster_snapshots')!;
    const frozenIdx = snaps.columns.indexOf('frozen_at');
    for (const row of snaps.rows) expect((row[frozenIdx] ?? '').trim()).toBe('v_sealed_at');
    const order = ['capsules', 'capsule_contract_versions', 'contract_acceptances', 'capsule_members', 'capsule_roster_snapshots', 'early_open_requests', 'early_open_votes', 'capsule_contributions', 'contribution_payloads', 'then_now_presentations', 'annual_records', 'annual_record_items'];
    const first = order.map((t) => parseInserts(showcase).find((i) => i.table === t)!.index);
    expect(first).toEqual([...first].sort((x, y) => x - y));
  });
});
