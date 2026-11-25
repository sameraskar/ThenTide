// src/domain/security/clientColumnGrants.static.test.ts
// Static check (KH-6..KH-8, 2026-11-22): every literal supabase `.from('<table>')` call in src/ and app/ uses only columns that the role `authenticated`
// may read. Column-level SELECT grants (0005 and later) mean that a column in .select(), .eq(), .order() ... that is not granted makes PostgREST answer
// "permission denied for table" at run time. Reads supabase/migrations and the source files only (no database, no network).
//
// Rules:
//   * grants are replayed in migration order: `revoke all|select on public.X from <roles>` clears table and column grants of X for those roles;
//     `grant select (cols) on public.X to <roles>` adds columns; `grant select on public.X to <roles>` adds a table-level grant (all columns).
//   * select('*') and an embedded relation are allowed only when the table (or the embedded table) has a table-level grant; embedded relations are
//     parsed recursively and their columns are checked against the embedded table. A relation that is not a known public table is a violation.
//   * filters and ordering: eq, neq, in, is, gt, gte, lt, lte, like, ilike, contains, containedBy, not, filter, textSearch, order, match, or.
//   * dynamic (non-literal) first arguments cannot be checked and are skipped; the count is asserted so a new dynamic call is noticed.
// Requirements: 27.2, 27.17, 27.19, 27.21, 23.50.

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = process.cwd();
const migrationsDir = path.resolve(root, 'supabase/migrations');

type Role = 'anon' | 'authenticated';
const ROLES: Role[] = ['anon', 'authenticated'];

/** noUncheckedIndexedAccess helper for regex groups and array elements. */
const s = (v: string | undefined): string => v ?? '';

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

function stripTsComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{(,])\/\/[^\n]*/g, '$1');
}

// ---- 1. Grants ------------------------------------------------------------------------------------------------------------------------------------

interface RoleGrants {
  tableLevel: Set<string>;
  columns: Map<string, Set<string>>;
}

function rolesOf(list: string): Role[] {
  const names = list.split(',').map((s) => s.trim().toLowerCase());
  const out = new Set<Role>();
  for (const n of names) {
    if (n === 'public') ROLES.forEach((r) => out.add(r));
    else if (n === 'anon' || n === 'authenticated') out.add(n);
  }
  return [...out];
}

function buildGrants(): { grants: Record<Role, RoleGrants>; tables: Set<string> } {
  const grants = {
    anon: { tableLevel: new Set<string>(), columns: new Map<string, Set<string>>() },
    authenticated: { tableLevel: new Set<string>(), columns: new Map<string, Set<string>>() },
  } as Record<Role, RoleGrants>;
  const tables = new Set<string>();

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();

  for (const file of files) {
    const sql = stripSqlComments(fs.readFileSync(path.join(migrationsDir, file), 'utf-8'));
    for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?(?:table|view)\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi)) tables.add(s(m[1]));

    type Ev = { index: number; apply: () => void };
    const events: Ev[] = [];

    for (const m of sql.matchAll(/revoke\s+(?:all|select)(?:\s+privileges)?\s+on\s+(?:table\s+)?((?:public\.\w+\s*,\s*)*public\.\w+)\s+from\s+([\w\s,]+?)\s*;/gi)) {
      const names = [...s(m[1]).matchAll(/public\.(\w+)/g)].map((x) => s(x[1]));
      const roles = rolesOf(s(m[2]));
      events.push({
        index: m.index ?? 0,
        apply: () => {
          for (const r of roles) for (const t of names) {
            grants[r].tableLevel.delete(t);
            grants[r].columns.delete(t);
          }
        },
      });
    }
    for (const m of sql.matchAll(/grant\s+select\s*\(([^)]*)\)\s*on\s+(?:table\s+)?public\.(\w+)\s+to\s+([\w\s,]+?)\s*;/gi)) {
      const cols = s(m[1]).split(',').map((c) => c.trim()).filter(Boolean);
      const t = s(m[2]);
      const roles = rolesOf(s(m[3]));
      events.push({
        index: m.index ?? 0,
        apply: () => {
          for (const r of roles) {
            const set = grants[r].columns.get(t) ?? new Set<string>();
            cols.forEach((c) => set.add(c));
            grants[r].columns.set(t, set);
          }
        },
      });
    }
    for (const m of sql.matchAll(/grant\s+select(?:\s*,\s*\w+)*\s+on\s+(?:table\s+)?public\.(\w+)\s+to\s+([\w\s,]+?)\s*;/gi)) {
      const t = s(m[1]);
      const roles = rolesOf(s(m[2]));
      events.push({ index: m.index ?? 0, apply: () => roles.forEach((r) => grants[r].tableLevel.add(t)) });
    }
    events.sort((a, b) => a.index - b.index).forEach((e) => e.apply());
  }
  return { grants, tables };
}

// ---- 2. Source scanning ---------------------------------------------------------------------------------------------------------------------------

interface Call {
  file: string;
  line: number;
  table: string;
  method: string;
  args: string;
}

function walk(dir: string, out: string[]): void {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.next') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
}

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  if (fs.existsSync(dir)) walk(dir, out);
  return out;
}

/** Resolves an import specifier of `fromFile` to a repo file (src/ or app/), or null for packages and unresolvable paths. */
function resolveImport(fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = path.resolve(root, 'src', spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(root, path.dirname(fromFile), spec);
  else return null;
  for (const cand of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return path.relative(root, cand).replace(/\\/g, '/');
  }
  return null;
}

/** Transitive import closure (static `from '...'`, side-effect `import '...'` and dynamic `import('...')`), test files excluded. */
function importClosure(entries: string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file) || /\.test\.(ts|tsx)$/.test(file)) continue;
    seen.add(file);
    const src = stripTsComments(fs.readFileSync(path.resolve(root, file), 'utf-8'));
    for (const m of src.matchAll(/(?:from\s*|import\s*\(\s*|import\s+)(['"])([^'"]+)\1/g)) {
      const target = resolveImport(file, s(m[2]));
      if (target && /\.(ts|tsx)$/.test(target)) queue.push(target);
    }
  }
  return seen;
}

/** Index of the character after the string literal that starts at i. */
function skipString(s: string, i: number): number {
  const q = s[i];
  let j = i + 1;
  while (j < s.length && s[j] !== q) {
    if (s[j] === '\\') j++;
    j++;
  }
  return j + 1;
}

/** Index of the parenthesis that closes the one at `open`, skipping string literals. */
function matchParen(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; ) {
    const ch = s[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipString(s, i);
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

function lineOf(src: string, index: number): number {
  return src.slice(0, index).split('\n').length;
}

function collectCalls(tables: Set<string>): Call[] {
  const files: string[] = [];
  walk(path.resolve(root, 'src'), files);
  walk(path.resolve(root, 'app'), files);
  const calls: Call[] = [];

  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf-8');
    const src = stripTsComments(raw);
    for (const m of src.matchAll(/\.from\(\s*(['"`])([a-z_]+)\1\s*\)/g)) {
      const table = s(m[2]);
      if (!tables.has(table)) continue; // storage buckets and non-table .from() calls
      let i = (m.index ?? 0) + m[0].length;
      for (;;) {
        const rest = /^\s*\.\s*(\w+)/.exec(src.slice(i));
        if (!rest) break;
        const nameEnd = i + rest[0].length;
        if (src[nameEnd] !== '(') break; // property access (.data, .error): end of the chain
        const close = matchParen(src, nameEnd);
        if (close < 0) break;
        calls.push({
          file: path.relative(root, file).replace(/\\/g, '/'),
          line: lineOf(src, i + rest[0].indexOf(s(rest[1]))),
          table,
          method: s(rest[1]),
          args: src.slice(nameEnd + 1, close),
        });
        i = close + 1;
      }
    }
  }
  return calls;
}

// ---- 3. Select grammar and checks -----------------------------------------------------------------------------------------------------------------

function splitTop(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

function firstStringArg(args: string): string | null {
  const m = /^\s*(['"`])((?:(?!\1)[^\\]|\\.)*)\1/.exec(args);
  if (!m) return null;
  if (m[1] === '`' && s(m[2]).includes('${')) return null;
  return s(m[2]);
}

function columnOf(item: string): string {
  let c = s(item.split('::')[0]);
  const colon = c.lastIndexOf(':');
  if (colon >= 0) c = c.slice(colon + 1);
  return s(c.split('->')[0]).trim();
}

function checkSelect(table: string, spec: string, role: Role, g: Record<Role, RoleGrants>, known: Set<string>, where: string, out: string[]): void {
  const tableWide = g[role].tableLevel.has(table);
  const cols = g[role].columns.get(table) ?? new Set<string>();
  for (const item of splitTop(spec)) {
    const open = item.indexOf('(');
    if (open >= 0) {
      const head = item.slice(0, open);
      const inner = item.slice(open + 1, item.lastIndexOf(')'));
      const colon = head.lastIndexOf(':');
      const alias = colon >= 0 ? head.slice(0, colon).trim() : '';
      const name = s(head.slice(colon + 1).split('!')[0]).trim();
      let target = name;
      if (!known.has(name)) {
        // "alias:fk_column(...)": the alias names the target table and the column is the join column, which must be readable on the parent too.
        if (known.has(alias)) {
          target = alias;
          if (!tableWide && !cols.has(name)) out.push(`${where}: ${table}.${name} (embed join column) is not granted to ${role}`);
        } else {
          out.push(`${where}: embedded relation "${name}" in ${table}.select is not a known public table`);
          continue;
        }
      }
      checkSelect(target, inner, role, g, known, where, out);
      continue;
    }
    if (item === '*') {
      if (!tableWide) out.push(`${where}: select('*') on ${table}: no table-level SELECT for ${role}`);
      continue;
    }
    const col = columnOf(item);
    if (!tableWide && !cols.has(col)) out.push(`${where}: ${table}.${col} (select) is not granted to ${role}`);
  }
}

const FILTERS = new Set(['eq', 'neq', 'in', 'is', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'contains', 'containedBy', 'not', 'filter', 'textSearch']);

function checkCall(c: Call, role: Role, g: Record<Role, RoleGrants>, known: Set<string>, out: string[], dynamic: string[]): void {
  const where = `${c.file}:${c.line}`;
  const tableWide = g[role].tableLevel.has(c.table);
  const cols = g[role].columns.get(c.table) ?? new Set<string>();
  const need = (col: string, what: string) => {
    if (!tableWide && !cols.has(col)) out.push(`${where}: ${c.table}.${col} (${what}) is not granted to ${role}`);
  };

  if (c.method === 'select') {
    const spec = c.args.trim() === '' ? '*' : firstStringArg(c.args);
    if (spec === null) dynamic.push(`${where}: select on ${c.table}`);
    else checkSelect(c.table, spec, role, g, known, where, out);
  } else if (FILTERS.has(c.method)) {
    const col = firstStringArg(c.args);
    if (col === null) dynamic.push(`${where}: .${c.method} on ${c.table}`);
    else need(s(col.split('->')[0]).trim(), c.method);
  } else if (c.method === 'order') {
    const col = firstStringArg(c.args);
    if (col === null) dynamic.push(`${where}: .order on ${c.table}`);
    else if (!/foreignTable|referencedTable/.test(c.args)) need(col, 'order');
  } else if (c.method === 'match') {
    for (const k of c.args.matchAll(/(?:^|[{,])\s*['"]?(\w+)['"]?\s*:/g)) need(s(k[1]), 'match');
  } else if (c.method === 'or') {
    const spec = firstStringArg(c.args);
    if (spec === null) dynamic.push(`${where}: .or on ${c.table}`);
    else for (const part of splitTop(spec)) need(s(part.split('.')[0]).trim(), 'or');
  }
}

// ---- 4. Tests -------------------------------------------------------------------------------------------------------------------------------------

describe('client column grants (static, KH-6..KH-8)', () => {
  const { grants, tables } = buildGrants();
  const calls = collectCalls(tables);

  it('parses the grant surface of 0005 (sanity: the scan is not vacuous)', () => {
    expect(grants.authenticated.columns.get('capsules')?.has('title')).toBe(true);
    expect(grants.authenticated.columns.get('capsules')?.has('owner_id')).toBe(false);
    expect(grants.authenticated.columns.get('capsules')?.has('sandbox_id')).toBe(false);
    expect(grants.authenticated.columns.get('demo_sandboxes')).toEqual(new Set(['id', 'clock_at', 'created_at', 'expires_at']));
    expect(grants.authenticated.columns.get('capsule_contributions')?.has('moderation_state')).toBe(false);
    expect(grants.authenticated.columns.get('capsule_contributions')?.has('content_type')).toBe(true);
    expect(grants.authenticated.tableLevel.has('events')).toBe(true);
    expect(grants.authenticated.tableLevel.has('capsules')).toBe(false);
  });

  it('finds the literal supabase table calls of src/ and app/', () => {
    expect(calls.length).toBeGreaterThan(25);
    const used = new Set(calls.map((c) => c.table));
    for (const t of ['capsules', 'demo_sandboxes', 'capsule_contributions', 'events']) expect(used.has(t)).toBe(true);
  });

  // Allow-list of files that are known violations reported elsewhere. KH-15 fixed the public Opened Capsule page (it now uses get_public_capsule),
  // so the list is empty. The stale-entry test below fails if an entry stops being a real violation.
  const KNOWN_OUT_OF_SCOPE: string[] = [];

  // Reads that appear in the public import closure but run ONLY for a signed-in user (each one first resolves the user id and returns without
  // querying when there is none), so anon never executes them. The static scan cannot see that guard, hence this documented allow-list, per
  // [file, table, reason]. A stale entry (no anon violation left for it) fails the test below.
  const ANON_SIGNED_IN_ONLY: ReadonlyArray<readonly [file: string, table: string, reason: string]> = [
    ['src/features/events/eventApi.ts', 'event_follows', 'getEventRoom queries follows inside `if (user)`; authenticated-only table (0020)'],
    ['src/features/events/eventApi.ts', 'profiles', 'getEventRoom reads the own notice acknowledgement inside `if (user)`'],
    ['src/features/notifications/notificationsApi.ts', 'notifications', 'listNotifications returns early without a user; authenticated-only table (0013)'],
    ['src/features/profile/profileServer.ts', 'profiles', 'getStoredTheme/getOwnProfile return null/none without a claims subject; own-row columns'],
  ];
  const anonSignedInOnly = (v: string): boolean =>
    ANON_SIGNED_IN_ONLY.some(([file, table]) => new RegExp(`^${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\d+: (${table}\\.|select\\('\\*'\\) on ${table}:)`).test(v));

  // Files that anon can reach: everything under app/(public)/** plus every module they import (transitively, src/ and app/ files only).
  const publicClosure = importClosure(
    walkFiles(path.resolve(root, 'app/(public)')).map((f) => path.relative(root, f).replace(/\\/g, '/')),
  );

  function allViolations(): { violations: string[]; dynamic: string[] } {
    const violations: string[] = [];
    const dynamic: string[] = [];
    for (const c of calls) checkCall(c, 'authenticated', grants, tables, violations, dynamic);
    return { violations: [...new Set(violations)], dynamic };
  }

  function anonViolations(): { violations: string[]; dynamic: string[] } {
    const violations: string[] = [];
    const dynamic: string[] = [];
    for (const c of calls) if (publicClosure.has(c.file)) checkCall(c, 'anon', grants, tables, violations, dynamic);
    return { violations: [...new Set(violations)], dynamic };
  }

  it('every column used by a literal .from(table) call is granted to authenticated', () => {
    const { violations, dynamic } = allViolations();
    const unexpected = violations.filter((v) => !KNOWN_OUT_OF_SCOPE.some((f) => v.startsWith(`${f}:`)));
    expect(unexpected, `violations:\n${unexpected.join('\n')}`).toEqual([]);
    expect(dynamic, `dynamic arguments cannot be checked:\n${dynamic.join('\n')}`).toEqual([]);
  });

  it('the public closure covers app/(public)/** and the modules it imports', () => {
    expect(publicClosure.has('app/(public)/explore/capsules/[id]/page.tsx')).toBe(true);
    expect(publicClosure.has('src/components/ui/Card.tsx')).toBe(true);
    expect(publicClosure.has('app/(app)/home/page.tsx')).toBe(false);
  });

  it('every column used by a literal .from(table) call reachable from app/(public)/** is granted to anon', () => {
    const { violations, dynamic } = anonViolations();
    const unexpected = violations.filter((v) => !KNOWN_OUT_OF_SCOPE.some((f) => v.startsWith(`${f}:`)) && !anonSignedInOnly(v));
    expect(unexpected, `anon violations:\n${unexpected.join('\n')}`).toEqual([]);
    expect(dynamic, `dynamic arguments cannot be checked:\n${dynamic.join('\n')}`).toEqual([]);
  });

  it('every signed-in-only allow-list entry is still a real anon violation (no stale entry)', () => {
    const { violations } = anonViolations();
    for (const [file, table] of ANON_SIGNED_IN_ONLY) {
      expect(violations.some((v) => anonSignedInOnly(v) && v.startsWith(`${file}:`) && v.includes(table)), `${file} ${table}`).toBe(true);
    }
  });

  it('public pages themselves (app/(public)/**) have no anon violation and no allow-list entry', () => {
    const { violations } = anonViolations();
    expect(violations.filter((v) => v.startsWith('app/(public)/'))).toEqual([]);
  });

  it('the reported out-of-scope entries are still real violations (no stale allow-list)', () => {
    const { violations } = allViolations();
    const anon = anonViolations().violations;
    for (const f of KNOWN_OUT_OF_SCOPE) {
      expect(violations.concat(anon).some((v) => v.startsWith(`${f}:`)), f).toBe(true);
    }
  });

  it('KH-15: the public opened capsule page reads through get_public_capsule and no table', () => {
    const file = 'app/(public)/explore/capsules/[id]/page.tsx';
    expect(calls.some((c) => c.file === file)).toBe(false);
    expect(fs.readFileSync(path.resolve(root, file), 'utf-8')).toContain("rpc('get_public_capsule'");
  });

  it('the anon check flags ungranted columns (negative control)', () => {
    const out: string[] = [];
    const dyn: string[] = [];
    checkCall({ file: 'x.ts', line: 1, table: 'capsules', method: 'select', args: "'id, owner_id'" }, 'anon', grants, tables, out, dyn);
    expect(out).toEqual(['x.ts:1: capsules.owner_id (select) is not granted to anon']);
  });

  it('KH-6, KH-7 and KH-8 modules have no violation at all', () => {
    const { violations } = allViolations();
    const modules = ['src/features/demo/', 'src/features/groups/', 'src/features/thenNow/'];
    expect(violations.filter((v) => modules.some((m) => v.startsWith(m)))).toEqual([]);
  });

  it('the checker flags what KH-6, KH-7 and KH-8 found (negative controls on synthetic calls)', () => {
    const bad: Call[] = [
      { file: 'x.ts', line: 1, table: 'capsules', method: 'select', args: "'id, sandbox_id, effective_opens_at'" },
      { file: 'x.ts', line: 2, table: 'capsules', method: 'eq', args: "'sandbox_id', id" },
      { file: 'x.ts', line: 3, table: 'capsules', method: 'select', args: "'id, owner_id'" },
      { file: 'x.ts', line: 4, table: 'capsule_contributions', method: 'select', args: "'id, type, created_at'" },
      { file: 'x.ts', line: 5, table: 'capsule_contributions', method: 'neq', args: "'moderation_state', 'quarantined'" },
      { file: 'x.ts', line: 6, table: 'demo_sandboxes', method: 'select', args: "'id, owner_id'" },
      { file: 'x.ts', line: 7, table: 'capsules', method: 'select', args: "'id, payload:contribution_payloads(body_text, payload_sha256)'" },
      { file: 'x.ts', line: 8, table: 'capsules', method: 'select', args: "'*'" },
    ];
    const out: string[] = [];
    const dyn: string[] = [];
    for (const c of bad) checkCall(c, 'authenticated', grants, tables, out, dyn);
    expect(out.map((v) => v.slice(v.indexOf(': ') + 2))).toEqual([
      'capsules.sandbox_id (select) is not granted to authenticated',
      'capsules.effective_opens_at (select) is not granted to authenticated',
      'capsules.sandbox_id (eq) is not granted to authenticated',
      'capsules.owner_id (select) is not granted to authenticated',
      'capsule_contributions.type (select) is not granted to authenticated',
      'capsule_contributions.moderation_state (neq) is not granted to authenticated',
      'demo_sandboxes.owner_id (select) is not granted to authenticated',
      'contribution_payloads.payload_sha256 (select) is not granted to authenticated',
      "select('*') on capsules: no table-level SELECT for authenticated",
    ]);
  });

  it('the corrected modules no longer use the ungranted columns', () => {
    const forbidden = [
      ['src/features/demo/demoApi.ts', /select\('[^']*(sandbox_id|owner_id|effective_opens_at)|\.eq\('sandbox_id'|\.from\('demo_sandboxes'\)/],
      ['src/features/groups/groupApi.ts', /select\('[^']*owner_id/],
      ['src/features/thenNow/thenNowApi.ts', /select\('[^']*\btype\b|moderation_state/],
    ] as const;
    for (const [file, re] of forbidden) {
      const code = stripTsComments(fs.readFileSync(path.resolve(root, file), 'utf-8'));
      expect(code, file).not.toMatch(re);
    }
  });
});
