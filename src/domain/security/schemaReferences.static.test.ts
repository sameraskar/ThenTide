// src/domain/security/schemaReferences.static.test.ts
// Static schema-reference check for follow-up KH-11 / KH-13 / KH-14 (2026-11-22). Reads supabase/migrations only (no database, no SQL execution). Comments and string literals are
// blanked (same length, newlines kept, so line numbers are real) before matching. For migrations 0008 to 0029 it checks that:
//   (1) every public.<table> / private.<table> used in from / join / insert into / update / delete from / references / alter table / create trigger|policy|index ... on exists
//       as a created table or view (0001 to 0029);
//   (2) every qualified alias.column, where the alias is bound in the same statement by "from|join <schema>.<table> [as] alias" (or "update <table> alias set"), exists in that table;
//       INSERT column lists, ON CONFLICT column lists and UPDATE ... SET targets are checked against the table too;
//   (3) every call app.fn(...) / private.fn(...) / public.fn(...) resolves to a defined function whose parameter count range (defaults honoured) contains the number of arguments,
//       and every "on function schema.fn(types)" in grant / revoke / comment names an existing overload with exactly that many parameters;
//   (4) every 'literal'::app.<enum> cast and every enum column "default 'literal'" uses a value of that enum (0001).
// Known false positives or open defects go into ALLOW_LIST below with a reason; an entry that no longer matches a hit fails the test (no stale entries).
// Requirements: 16.16, 16.18, 20.28, 11.24, 27.24, 27.45.

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const migrationsDir = path.resolve(process.cwd(), 'supabase/migrations');

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Allow-list. Key = `${migration number}|${kind}|${detail}`. status FALSE_POSITIVE = the checker cannot see why the SQL is valid; OPEN = a real defect that is NOT fixed yet.
// ---------------------------------------------------------------------------------------------------------------------------------------------------
interface Allowed {
  file: string; // migration number prefix, e.g. '0015'
  kind: Kind;
  detail: string;
  status: 'FALSE_POSITIVE' | 'OPEN';
  reason: string;
}
const ALLOW_LIST: Allowed[] = [];

type Kind = 'unknown_relation' | 'unknown_column' | 'unknown_function' | 'function_arity' | 'unknown_enum_value' | 'unknown_type' | 'unparenthesised_field_access';
interface Hit {
  file: string;
  line: number;
  kind: Kind;
  detail: string;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------------------------------------------------------------------------------
function blankComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/--[^\n]*/g, (m) => ' '.repeat(m.length));
}
function blankStrings(sql: string): string {
  return sql.replace(/'(?:[^']|'')*'/g, (m) => "'" + m.slice(1, -1).replace(/[^\n]/g, ' ') + "'");
}
function lineOf(text: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}
function matchParen(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

interface Relation {
  columns: Set<string>;
  types: Map<string, string>; // column -> declared type (first token, schema-qualified when given)
  isView: boolean;
}
interface FnSig {
  min: number;
  max: number;
}
interface Schema {
  relations: Map<string, Relation>; // 'public.capsules'
  functions: Map<string, FnSig[]>; // 'app.capsule_state'
  enums: Map<string, Set<string>>; // 'app.moderation_state'
  composites: Set<string>; // 'app.capsule_state_t'
}

interface Source {
  file: string; // 0024_notifications_rpcs.sql
  raw: string; // comments blanked, strings intact
  sql: string; // comments and strings blanked
}

function loadSources(): Source[] {
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort()
    .map((file) => {
      const raw = blankComments(fs.readFileSync(path.join(migrationsDir, file), 'utf-8'));
      return { file, raw, sql: blankStrings(raw) };
    });
}

const SYSTEM_COLUMNS = new Set(['ctid', 'xmin', 'xmax', 'cmin', 'cmax', 'tableoid']);

function buildSchema(sources: Source[]): Schema {
  const schema: Schema = { relations: new Map(), functions: new Map(), enums: new Map(), composites: new Set() };
  for (const s of sources) {
    for (const m of s.sql.matchAll(/create\s+type\s+(app|public)\.(\w+)\s+as\s*\(/gi)) schema.composites.add(`${m[1]}.${m[2]}`);
    // enums (0001) use the raw text because the values are string literals
    for (const m of s.raw.matchAll(/create\s+type\s+(app|public)\.(\w+)\s+as\s+enum\s*\(([^)]*)\)/gi)) {
      schema.enums.set(`${m[1]}.${m[2]}`, new Set([...m[3]!.matchAll(/'([^']*)'/g)].map((v) => v[1]!)));
    }
    // tables
    const createRe = /create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(public|private)\.(\w+)\s*\(/gi;
    let match: RegExpExecArray | null;
    while ((match = createRe.exec(s.sql)) !== null) {
      const open = match.index + match[0].length - 1;
      const close = matchParen(s.sql, open);
      const key = `${match[1]}.${match[2]}`;
      const rel: Relation = schema.relations.get(key) ?? { columns: new Set(), types: new Map(), isView: false };
      for (const raw of splitTopLevel(s.sql.slice(open + 1, close))) {
        const item = raw.trim();
        if (!item || /^(constraint|primary|foreign|unique|check|like|exclude)\b/i.test(item)) continue;
        const col = /^"?(\w+)"?\s*((?:\w+\.)?\w+)?/.exec(item);
        if (!col) continue;
        rel.columns.add(col[1]!);
        if (col[2]) rel.types.set(col[1]!, col[2]!.toLowerCase());
      }
      schema.relations.set(key, rel);
    }
    // views (columns unknown: never column-checked)
    for (const m of s.sql.matchAll(/create\s+(?:or\s+replace\s+)?(?:materialized\s+)?view\s+(public|private)\.(\w+)/gi)) {
      schema.relations.set(`${m[1]}.${m[2]}`, { columns: new Set(), types: new Map(), isView: true });
    }
    // alter table ... add column
    for (const stmt of s.sql.split(';')) {
      const alter = /alter\s+table\s+(?:only\s+)?(public|private)\.(\w+)\s+add\s+column/i.exec(stmt);
      if (!alter) continue;
      const rel = schema.relations.get(`${alter[1]}.${alter[2]}`);
      if (!rel) continue;
      for (const col of stmt.matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?"?(\w+)"?\s*((?:\w+\.)?\w+)?/gi)) {
        rel.columns.add(col[1]!);
        if (col[2]) rel.types.set(col[1]!, col[2]!.toLowerCase());
      }
    }
    // functions
    const fnRe = /create\s+(?:or\s+replace\s+)?function\s+(app|private|public)\.(\w+)\s*\(/gi;
    while ((match = fnRe.exec(s.sql)) !== null) {
      const open = match.index + match[0].length - 1;
      const close = matchParen(s.sql, open);
      const items = splitTopLevel(s.sql.slice(open + 1, close)).map((i) => i.trim()).filter(Boolean);
      const withDefault = items.filter((i) => /\bdefault\b/i.test(i) || /\s=\s/.test(i)).length;
      const sig: FnSig = { min: items.length - withDefault, max: items.length };
      const key = `${match[1]}.${match[2]}`;
      const list = schema.functions.get(key) ?? [];
      // a later create or replace with the same parameter range replaces nothing new; keep distinct ranges
      if (!list.some((x) => x.min === sig.min && x.max === sig.max)) list.push(sig);
      schema.functions.set(key, list);
    }
  }
  return schema;
}

const KEYWORDS = new Set(
  (
    'where on for set join left right inner cross group order limit using into values from union except intersect returning natural full lateral when then else end and or not as ' +
    'select to with having offset fetch window do loop is in by case exists outer if only using returning default'
  ).split(' '),
);

function isStatementWithoutAliases(stmt: string): boolean {
  return /^\s*(grant|revoke|comment|drop|alter\s+publication)\b/i.test(stmt);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Analysis of one migration
// ---------------------------------------------------------------------------------------------------------------------------------------------------
function analyze(source: Source, schema: Schema): Hit[] {
  const hits: Hit[] = [];
  const { sql, raw, file } = source;
  const add = (index: number, kind: Kind, detail: string) => hits.push({ file, line: lineOf(sql, index), kind, detail });

  // (1) relations
  const relRe = /\b(from|join|into|update|table|on|references|only)\s+(?:only\s+)?(public|private)\.(\w+)\b(?!\s*\()/gi;
  let m: RegExpExecArray | null;
  while ((m = relRe.exec(sql)) !== null) {
    const key = `${m[2]}.${m[3]}`;
    if (!schema.relations.has(key)) add(m.index, 'unknown_relation', key);
  }
  // relation names followed by "(" that are neither tables nor functions (insert into public.x (cols), references public.x(id))
  const relParenRe = /\b(into|references|table|on|from|join)\s+(public|private)\.(\w+)\s*\(/gi;
  while ((m = relParenRe.exec(sql)) !== null) {
    const key = `${m[2]}.${m[3]}`;
    if (schema.relations.has(key)) continue;
    if (/^(into|references|table)$/i.test(m[1]!) && !schema.functions.has(key)) add(m.index, 'unknown_relation', key);
  }

  // (2) alias.column per statement, INSERT column lists, ON CONFLICT lists, UPDATE ... SET targets
  let offset = 0;
  for (const stmt of sql.split(';')) {
    const stmtStart = offset;
    offset += stmt.length + 1;
    if (!stmt.trim() || isStatementWithoutAliases(stmt)) continue;

    const bindings = new Map<string, Set<string>>(); // alias -> relation keys
    const bind = (alias: string, key: string) => {
      if (!alias || KEYWORDS.has(alias.toLowerCase())) return;
      if (!bindings.has(alias)) bindings.set(alias, new Set());
      bindings.get(alias)!.add(key);
    };
    for (const b of stmt.matchAll(/\b(?:from|join)\s+(?:only\s+)?(public|private)\.(\w+)(?!\s*\()(?:\s+as)?(?:\s+(\w+))?/gi)) {
      bind(b[2]!, `${b[1]}.${b[2]}`);
      if (b[3]) bind(b[3], `${b[1]}.${b[2]}`);
    }
    for (const b of stmt.matchAll(/,\s*(public|private)\.(\w+)(?!\s*\()(?:\s+as)?\s+(\w+)/gi)) bind(b[3]!, `${b[1]}.${b[2]}`);
    for (const b of stmt.matchAll(/\bupdate\s+(?:only\s+)?(public|private)\.(\w+)(?:\s+(?:as\s+)?(\w+))?\s+set\b/gi)) {
      bind(b[2]!, `${b[1]}.${b[2]}`);
      if (b[3]) bind(b[3], `${b[1]}.${b[2]}`);
    }
    for (const [alias, keys] of bindings) {
      const rels = [...keys].map((k) => schema.relations.get(k)).filter((r): r is Relation => !!r);
      if (rels.length === 0 || rels.some((r) => r.isView)) continue; // unknown relation is reported by (1); views have no known columns
      const seen = new Set<string>();
      for (const ref of stmt.matchAll(new RegExp(`(?<![\\w.])${alias}\\.(\\w+)`, 'g'))) {
        const col = ref[1]!;
        if (seen.has(col) || SYSTEM_COLUMNS.has(col)) continue;
        if (!rels.some((r) => r.columns.has(col))) {
          seen.add(col);
          add(stmtStart + ref.index!, 'unknown_column', `${[...keys].join('|')} alias ${alias}: ${col}`);
        }
      }
    }

    // INSERT column list and ON CONFLICT (cols)
    const ins = /insert\s+into\s+(public|private)\.(\w+)\s*\(([^)]*)\)/i.exec(stmt);
    if (ins) {
      const rel = schema.relations.get(`${ins[1]}.${ins[2]}`);
      if (rel && !rel.isView) {
        for (const c of ins[3]!.split(',').map((x) => x.trim().replace(/"/g, '')).filter(Boolean)) {
          if (!rel.columns.has(c)) add(stmtStart + ins.index, 'unknown_column', `${ins[1]}.${ins[2]} insert column: ${c}`);
        }
        const conflict = /on\s+conflict\s*\(([^()]*)\)/i.exec(stmt);
        if (conflict) {
          for (const c of conflict[1]!.split(',').map((x) => x.trim()).filter(Boolean)) {
            if (!rel.columns.has(c)) add(stmtStart + ins.index, 'unknown_column', `${ins[1]}.${ins[2]} on conflict column: ${c}`);
          }
        }
      }
    }
    // UPDATE ... SET a = ..., b = ...
    const upd = /\bupdate\s+(?:only\s+)?(public|private)\.(\w+)(?:\s+(?:as\s+)?(?!set\b)\w+)?\s+set\b/i.exec(stmt);
    if (upd) {
      const rel = schema.relations.get(`${upd[1]}.${upd[2]}`);
      if (rel && !rel.isView) {
        const rest = stmt.slice(upd.index + upd[0].length);
        let depth = 0;
        let end = rest.length;
        for (let i = 0; i < rest.length; i++) {
          if (rest[i] === '(') depth++;
          else if (rest[i] === ')') depth--;
          else if (depth === 0 && /^(where|from|returning)\b/i.test(rest.slice(i)) && (i === 0 || /\s/.test(rest[i - 1]!))) {
            end = i;
            break;
          }
        }
        for (const part of splitTopLevel(rest.slice(0, end))) {
          const t = /^\s*"?(\w+)"?\s*=/.exec(part);
          if (t && !rel.columns.has(t[1]!)) add(stmtStart + upd.index, 'unknown_column', `${upd[1]}.${upd[2]} update set column: ${t[1]}`);
        }
      }
    }
  }

  // (3) function calls and function signatures
  const callRe = /\b(app|private|public)\.(\w+)\s*\(/g;
  while ((m = callRe.exec(sql)) !== null) {
    const key = `${m[1]}.${m[2]}`;
    const before = sql.slice(Math.max(0, m.index - 60), m.index);
    const open = m.index + m[0].length - 1;
    const close = matchParen(sql, open);
    if (close < 0) continue;
    const inner = sql.slice(open + 1, close);
    const argc = splitTopLevel(inner).filter((x) => x.trim()).length;
    if (/\bcreate\s+(?:or\s+replace\s+)?function\s+$/i.test(before)) continue; // definition
    if (/\bdrop\s+function\s+(?:if\s+exists\s+)?$/i.test(before)) continue; // drop if exists tolerates anything
    if (/\b(?:create|alter|drop)\s+(?:unique\s+)?(?:index|trigger|table|type|policy)\b[^;]*$/i.test(before) && schema.relations.has(key)) continue;
    if (schema.relations.has(key) && !schema.functions.has(key)) continue; // table or view followed by a column list
    const sigs = schema.functions.get(key);
    if (!sigs) {
      add(m.index, 'unknown_function', key);
      continue;
    }
    if (/\bon\s+function\s+$/i.test(before)) {
      // grant / revoke / comment: the type list names the overload, so the count must equal a full parameter count
      if (!sigs.some((s) => s.max === argc)) add(m.index, 'function_arity', `${key} signature with ${argc} parameter(s) (defined: ${sigs.map((s) => s.max).join('|')})`);
      continue;
    }
    if (!sigs.some((s) => s.min <= argc && argc <= s.max)) {
      add(m.index, 'function_arity', `${key} called with ${argc} argument(s) (defined: ${sigs.map((s) => (s.min === s.max ? s.max : `${s.min}..${s.max}`)).join('|')})`);
    }
  }

  // (3b) types: every other schema-qualified name without "(" (parameter types, casts, declarations) must be an enum, a composite type or a relation row type
  const typeRe = /\b(app|public)\.(\w+)\b(?!\s*\()/g;
  while ((m = typeRe.exec(sql)) !== null) {
    const key = `${m[1]}.${m[2]}`;
    const before = sql.slice(Math.max(0, m.index - 40), m.index);
    if (/\b(?:from|join|into|update|table|on|references|only)\s+$/i.test(before)) continue; // reported by (1)
    if (/\bschema\s+$/i.test(before) || /\.$/.test(before.trimEnd())) continue;
    if (!schema.enums.has(key) && !schema.composites.has(key) && !schema.relations.has(key)) add(m.index, 'unknown_type', key);
  }

  // (3c) field access on a function result needs parentheses: "(app.capsule_state(c)).status", never "app.capsule_state(c).status"
  for (const f of sql.matchAll(/(?<!\()\b(app|private|public)\.(\w+)\s*\(([^()]*)\)\s*\.\s*(\w+)/g)) {
    add(f.index!, 'unparenthesised_field_access', `${f[1]}.${f[2]}(...).${f[4]}`);
  }

  // (4) enum literals (raw text: string contents are needed)
  for (const e of raw.matchAll(/'([^']*)'\s*::\s*(app)\.(\w+)(?!\w|\s*\()/g)) {
    const values = schema.enums.get(`${e[2]}.${e[3]}`);
    if (values && !values.has(e[1]!)) add(e.index!, 'unknown_enum_value', `app.${e[3]}: '${e[1]}'`);
  }
  for (const t of sql.matchAll(/create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(public|private)\.(\w+)\s*\(/gi)) {
    const open = t.index! + t[0].length - 1;
    const close = matchParen(sql, open);
    const rawBody = raw.slice(open + 1, close);
    let pos = 0;
    for (const item of splitTopLevel(rawBody)) {
      const def = /^\s*"?(\w+)"?\s+(app)\.(\w+)\b[^]*?\bdefault\s+'([^']*)'/i.exec(item);
      if (def) {
        const values = schema.enums.get(`${def[2]}.${def[3]}`);
        if (values && !values.has(def[4]!)) add(open + 1 + pos, 'unknown_enum_value', `${t[1]}.${t[2]}.${def[1]} default '${def[4]}' is not a value of app.${def[3]}`);
      }
      pos += item.length + 1;
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------------------------------------------------------------
const sources = loadSources();
const schema = buildSchema(sources);
const checked = sources.filter((s) => {
  const n = Number(s.file.slice(0, 4));
  return n >= 8 && n <= 29;
});
const allHits = checked.flatMap((s) => analyze(s, schema));
const keyOf = (file: string, kind: string, detail: string) => `${file.slice(0, 4)}|${kind}|${detail}`;
const allowed = new Map(ALLOW_LIST.map((a) => [keyOf(a.file, a.kind, a.detail), a]));

describe('schema model built from migrations 0001 to 0029', () => {
  it('knows the real tables, columns, enums and function signatures', () => {
    const refl = schema.relations.get('public.contribution_reflections')!;
    expect([...refl.columns]).toEqual(expect.arrayContaining(['id', 'contribution_id', 'author_id', 'body', 'moderation_state', 'demo_scope', 'sandbox_id']));
    expect(refl.columns.has('capsule_id')).toBe(false);
    expect(schema.relations.has('public.capsule_reflections')).toBe(false);
    expect(schema.relations.get('public.capsule_members')!.columns.has('membership_status')).toBe(false);
    expect(schema.relations.get('public.events')!.columns.has('is_visible')).toBe(false);
    expect(schema.relations.get('public.invitations')!.columns.has('user_id')).toBe(false);
    expect(schema.relations.get('public.invitations')!.columns.has('invitee_id')).toBe(true);
    expect([...schema.enums.get('app.moderation_state')!]).toEqual(['visible', 'restricted', 'quarantined']);
    expect(schema.functions.get('app.can_read_payload')).toEqual([{ min: 1, max: 1 }]);
    expect(schema.functions.get('app.audit')).toEqual([{ min: 2, max: 6 }]);
    expect(schema.relations.size).toBeGreaterThan(30);
    expect(schema.functions.size).toBeGreaterThan(80);
  });
});

describe('the checker detects what it is meant to detect (negative controls)', () => {
  const synthetic = (body: string): Hit[] => {
    const text = `create function app.sample() returns void language plpgsql as $$ begin ${body} end $$;`;
    return analyze({ file: '0099_synthetic.sql', raw: text, sql: blankStrings(text) }, schema);
  };
  it('flags an unknown table, an unknown alias column, a wrong argument count, an unknown function and a bad enum literal', () => {
    expect(synthetic('perform 1 from public.capsule_reflections r;').map((h) => h.kind)).toContain('unknown_relation');
    expect(synthetic('perform 1 from public.events e where e.is_visible = true;').map((h) => h.detail).join()).toMatch(/e: is_visible/);
    expect(synthetic('perform 1 from public.capsule_members cm where cm.membership_status = 1;').map((h) => h.detail).join()).toMatch(/membership_status/);
    expect(synthetic('perform app.can_read_payload(a, b);').map((h) => h.kind)).toContain('function_arity');
    expect(synthetic('perform app.no_such_function(1);').map((h) => h.kind)).toContain('unknown_function');
    expect(synthetic("perform 'active'::app.moderation_state;").map((h) => h.kind)).toContain('unknown_enum_value');
    expect(synthetic('insert into public.contribution_reflections (capsule_id) values (1);').map((h) => h.detail).join()).toMatch(/insert column: capsule_id/);
    expect(synthetic("update public.invitations set user_id = 1 where id = 2;").map((h) => h.detail).join()).toMatch(/update set column: user_id/);
  });
  it('accepts valid references (defaults honoured, composite access, aliases)', () => {
    expect(synthetic('perform app.can_read_payload(x); perform app.audit(a, b); perform app.audit(a, b, c, d, e, f);')).toEqual([]);
    expect(synthetic('perform 1 from public.contribution_reflections r join public.capsule_contributions cc on cc.id = r.contribution_id where r.author_id = cc.author_id;')).toEqual([]);
    expect(synthetic("perform (app.capsule_state(c)).status <> 'FILLING'::app.capsule_status;")).toEqual([]);
  });
});

describe('KH-11 / KH-13 / KH-14: identifiers that do not exist are gone from migrations 0002 to 0029', () => {
  const body = sources.filter((s) => Number(s.file.slice(0, 4)) >= 2);
  // [label, pattern, useRaw]: useRaw = match against the text with string literals intact (comments are always removed)
  const forbidden: Array<[string, RegExp, boolean]> = [
    ['public.capsule_reflections (the table is contribution_reflections)', /\bcapsule_reflections\b/i, false],
    ['events.is_visible (events has no such column)', /\bis_visible\b/i, false],
    ['capsule_members.membership_status', /\bmembership_status\b/i, false],
    ['capsule_members.is_owner (the column is is_creator)', /\bis_owner\b/i, false],
    ['capsule_members.member_id or a capsule_members status column', /\bm\.member_id\b|m\.status\s*=\s*'ACCEPTED'/i, true],
    ['two-argument app.can_read_payload (the helper takes the contribution id only)', /app\.can_read_payload\s*\(\s*[^(),]+,/i, false],
    ['app.capsule_state compared as a whole composite (compare (app.capsule_state(c)).status)', /app\.capsule_state\s*\([^()]*\)\s*(?:<>|=)\s*'/i, true],
    ['the app.capsule_state_t composite used as an enum literal type', /'\w+'\s*::\s*app\.capsule_state_t/i, true],
  ];
  for (const [label, re, useRaw] of forbidden) {
    it(`no migration uses ${label}`, () => {
      const found = body.filter((s) => re.test(useRaw ? s.raw : s.sql)).map((s) => s.file);
      expect(found, label).toEqual([]);
    });
  }
  it('app.can_read_target has exactly one definition', () => {
    const defs = body.filter((s) => /create\s+(?:or\s+replace\s+)?function\s+app\.can_read_target\s*\(/i.test(s.sql)).map((s) => s.file);
    expect(defs).toEqual(['0025_source_cards.sql']);
  });
});

describe('KH-11: notification triggers', () => {
  const sql = sources.find((s) => s.file.startsWith('0024'))!.raw; // string literals intact
  it('both triggers are attached to the real tables', () => {
    expect(sql).toMatch(/create\s+trigger\s+tt40_notify_group_contribution\s+after\s+insert\s+on\s+public\.capsule_contributions/i);
    expect(sql).toMatch(/create\s+trigger\s+tt40_notify_group_reflection\s+after\s+insert\s+on\s+public\.contribution_reflections/i);
  });
  it('both trigger functions return early for template, showcase and sandbox_clone rows, before any notification', () => {
    for (const fn of ['app.notify_group_contribution', 'app.notify_group_reflection']) {
      const start = sql.search(new RegExp(`create or replace function ${fn.replace('.', '\\.')}\\(`, 'i'));
      const end = sql.indexOf('end $$;', start);
      const body = sql.slice(start, end);
      const guard = body.search(/private\.exception_active\s*\(\s*'sandbox_clone'\s*,\s*NEW\.sandbox_id\s*\)/i);
      expect(guard, fn).toBeGreaterThan(-1);
      expect(body, fn).toMatch(/NEW\.demo_scope\s+in\s*\(\s*'template'::app\.demo_scope\s*,\s*'showcase'::app\.demo_scope\s*\)/i);
      expect(guard, fn).toBeLessThan(body.search(/app\.notify\s*\(/i));
      expect(body, fn).toMatch(/security\s+definer/i);
      expect(body, fn).toMatch(/set\s+search_path\s*=\s*''/i);
    }
    expect(sql).toMatch(/revoke\s+all\s+on\s+function\s+app\.notify_group_contribution\(\)\s+from\s+public,\s*anon,\s*authenticated/i);
    expect(sql).toMatch(/revoke\s+all\s+on\s+function\s+app\.notify_group_reflection\(\)\s+from\s+public,\s*anon,\s*authenticated/i);
  });
  it('the actor is excluded and recipients come from capsule_members', () => {
    expect(sql).toMatch(/m\.user_id\s*<>\s*NEW\.author_id/i);
    expect(sql).toMatch(/from\s+public\.capsule_members\s+cm\s+where\s+cm\.capsule_id\s*=\s*v_capsule\.id/i);
  });
});

describe('schema references in migrations 0008 to 0029', () => {
  it('parsed a meaningful number of statements', () => {
    const calls = checked.reduce((n, s) => n + (s.sql.match(/\b(?:app|private|public)\.\w+\s*\(/g) ?? []).length, 0);
    const aliases = checked.reduce((n, s) => n + (s.sql.match(/\b(?:from|join)\s+public\.\w+\s+(?:as\s+)?\w+/gi) ?? []).length, 0);
    expect(checked.length).toBe(22);
    expect(calls).toBeGreaterThan(500);
    expect(aliases).toBeGreaterThan(100);
  });

  it('has no unlisted hit (unknown table, column, function, argument count or enum value)', () => {
    const unlisted = allHits.filter((h) => !allowed.has(keyOf(h.file, h.kind, h.detail)));
    expect(unlisted.map((h) => `${h.file}:${h.line} ${h.kind}: ${h.detail}`)).toEqual([]);
  });

  it('has no stale allow-list entry and every entry has a reason', () => {
    const hitKeys = new Set(allHits.map((h) => keyOf(h.file, h.kind, h.detail)));
    for (const a of ALLOW_LIST) {
      expect(a.reason.length, `${a.file} ${a.detail}`).toBeGreaterThan(10);
      expect(hitKeys.has(keyOf(a.file, a.kind, a.detail)), `stale allow-list entry ${a.file} ${a.kind} ${a.detail}`).toBe(true);
    }
  });
});
