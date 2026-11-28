// src/domain/security/workerRpcWrappers.static.test.ts
// Static check (nothing executed, no database, no network): the Edge Functions call `supabase.rpc('<name>')` with no `.schema()`, so PostgREST resolves the name in schema public.
// This test makes sure that (1) every rpc name used under supabase/functions is a public function defined by a migration, (2) migration 0030 defines one thin SECURITY DEFINER
// service-role-only wrapper per private/app target with identical parameters and return type, (3) the call sites pass exactly the wrapper's parameter names.
// Requirements: 27.5, 27.9, 21.1, 21.6, 12.20, 4.24, 11.23.

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = process.cwd();
const migrationsDir = path.resolve(root, 'supabase/migrations');
const functionsDir = path.resolve(root, 'supabase/functions');
const WRAPPER_FILE = '0030_edge_worker_rpc_wrappers.sql';

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

function closeParen(text: string, open: number): number {
  let depth = 0;
  let inString = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'") inString = !inString;
    if (inString) continue;
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inString = false;
  let cur = '';
  for (const ch of text) {
    if (ch === "'") inString = !inString;
    if (!inString) {
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      if (ch === ')' || ch === ']' || ch === '}') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(cur);
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();

interface Param {
  name: string;
  type: string;
  def: string | null;
}

interface FnDef {
  file: string;
  schema: string;
  name: string;
  params: Param[];
  returns: string;
  header: string;
  body: string;
}

export function parseParams(argList: string): Param[] {
  return splitTopLevel(argList)
    .map(norm)
    .filter(Boolean)
    .map((p) => {
      const m = /^(\w+)\s+([\s\S]+)$/.exec(p)!;
      const [type, def] = m[2]!.split(/\s+default\s+/i);
      return { name: m[1]!, type: type!.trim(), def: def === undefined ? null : def.trim() };
    });
}

export function parseFunctions(file: string, sql: string): FnDef[] {
  const out: FnDef[] = [];
  const re = /create\s+(?:or\s+replace\s+)?function\s+(\w+)\.(\w+)\s*\(/gi;
  let hit: RegExpExecArray | null;
  while ((hit = re.exec(sql))) {
    const open = hit.index + hit[0].length - 1;
    const close = closeParen(sql, open);
    if (close < 0) continue;
    const rest = sql.slice(close + 1);
    const asm = /\bas\s+(\$\w*\$)/i.exec(rest);
    if (!asm) continue;
    const header = rest.slice(0, asm.index);
    const tag = asm[1]!;
    const bodyStart = asm.index + asm[0].length;
    const bodyEnd = rest.indexOf(tag, bodyStart);
    out.push({
      file,
      schema: hit[1]!.toLowerCase(),
      name: hit[2]!.toLowerCase(),
      params: parseParams(sql.slice(open + 1, close)),
      returns: norm(/returns\s+([\s\S]*?)\s+language\b/i.exec(header)?.[1] ?? ''),
      header: norm(header),
      body: bodyEnd < 0 ? '' : rest.slice(bodyStart, bodyEnd),
    });
  }
  return out;
}

const migrations = fs
  .readdirSync(migrationsDir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f))
  .sort()
  .map((file) => ({ file, sql: stripSqlComments(fs.readFileSync(path.join(migrationsDir, file), 'utf-8')) }));

const allDefs = migrations.flatMap((m) => parseFunctions(m.file, m.sql));
const wrapperMigration = migrations.find((m) => m.file === WRAPPER_FILE);
const wrappers = allDefs.filter((d) => d.file === WRAPPER_FILE);

/** Latest definition of schema.name (a later CREATE OR REPLACE wins). */
function latest(schema: string, name: string): FnDef | undefined {
  return [...allDefs].reverse().find((d) => d.schema === schema && d.name === name);
}

// ---- Edge Function call sites --------------------------------------------------------------------------------------------------------------------------------------

interface RpcCall {
  file: string;
  name: string;
  keys: string[];
}

function walk(dir: string, out: string[]): void {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push(p);
  }
}

export function rpcCalls(file: string, src: string): RpcCall[] {
  const calls: RpcCall[] = [];
  const re = /\.rpc\(\s*'(\w+)'\s*(,\s*\{)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const keys: string[] = [];
    if (m[2]) {
      const open = m.index + m[0].length - 1;
      let depth = 0;
      let close = -1;
      for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') {
          depth--;
          if (depth === 0) {
            close = i;
            break;
          }
        }
      }
      for (const part of splitTopLevel(src.slice(open + 1, close))) {
        const k = /^\s*(?:\/\/[^\n]*\n\s*)*(\w+)\s*:/.exec(part);
        if (k) keys.push(k[1]!);
      }
    }
    calls.push({ file, name: m[1]!, keys });
  }
  return calls;
}

const sourceFiles: string[] = [];
walk(functionsDir, sourceFiles);
const calls = sourceFiles.flatMap((f) => rpcCalls(path.relative(root, f).replace(/\\/g, '/'), fs.readFileSync(f, 'utf-8')));

const PASSTHROUGH_TARGETS: Record<string, [string, string]> = {
  worker_process_due_transitions: ['private', 'process_due_transitions'],
  worker_process_due_sandboxes: ['private', 'process_due_sandboxes'],
  worker_list_expired_anonymous_users: ['private', 'list_expired_anonymous_users'],
  worker_record_anonymous_user_deleted: ['private', 'record_anonymous_user_deleted'],
  worker_list_stale_staging_objects: ['private', 'list_stale_staging_objects'],
  worker_list_orphan_media_objects: ['private', 'list_orphan_media_objects'],
  worker_claim_ai_jobs: ['private', 'claim_ai_jobs'],
  worker_ai_reserve: ['private', 'ai_reserve'],
  worker_keepalive: ['app', 'keepalive'],
  worker_finalize_precheck: ['private', 'finalize_precheck'],
  worker_finalize_media_asset: ['private', 'finalize_media_asset'],
};

const GUARD = "if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then";

describe('Edge Function rpc() names resolve to public functions', () => {
  it('finds the Edge Function call sites', () => {
    expect(calls.length).toBeGreaterThanOrEqual(12);
    expect(new Set(calls.map((c) => c.file)).size).toBeGreaterThanOrEqual(6);
  });

  it('every .rpc(name) under supabase/functions is a function defined in schema public by a migration', () => {
    const missing = calls.filter((c) => !latest('public', c.name)).map((c) => `${c.file}: rpc('${c.name}')`);
    expect(missing).toEqual([]);
  });

  it('no Edge Function selects a schema (.schema() would bypass the public wrappers)', () => {
    for (const f of sourceFiles) {
      expect(fs.readFileSync(f, 'utf-8'), f).not.toMatch(/\.schema\s*\(|db\s*:\s*\{\s*schema/);
    }
  });

  it('every rpc() call passes the wrapper or function parameter names (no unknown key, no missing required parameter)', () => {
    for (const c of calls) {
      const fn = latest('public', c.name)!;
      const names = fn.params.map((p) => p.name);
      const required = fn.params.filter((p) => p.def === null).map((p) => p.name);
      expect(names, `${c.file} ${c.name}`).toEqual(expect.arrayContaining(c.keys));
      expect(c.keys, `${c.file} ${c.name}`).toEqual(expect.arrayContaining(required));
    }
  });

  it('every wrapper of 0030 is called by an Edge Function', () => {
    const called = new Set(calls.map((c) => c.name));
    expect(wrappers.map((w) => w.name).sort()).toEqual([...called].filter((n) => n.startsWith('worker_')).sort());
  });

  it('rpcCalls extracts top-level keys only', () => {
    const src = "await c.rpc('x', {\n  p_a: 1,\n  p_b: { k: 1, j: 2 },\n});\nawait c.rpc('y');";
    expect(rpcCalls('t.ts', src)).toEqual([
      { file: 't.ts', name: 'x', keys: ['p_a', 'p_b'] },
      { file: 't.ts', name: 'y', keys: [] },
    ]);
  });
});

describe(`${WRAPPER_FILE}: service-role-only public wrappers`, () => {
  const sql = wrapperMigration?.sql ?? '';

  it('exists and defines twelve public.worker_* functions', () => {
    expect(wrapperMigration).toBeDefined();
    expect(wrappers).toHaveLength(12);
    for (const w of wrappers) {
      expect(w.schema).toBe('public');
      expect(w.name.startsWith('worker_')).toBe(true);
    }
  });

  it('each wrapper is SECURITY DEFINER with search_path = \'\' and a plpgsql body', () => {
    for (const w of wrappers) {
      expect(w.header, w.name).toMatch(/\bsecurity definer\b/);
      expect(w.header, w.name).toMatch(/\bset search_path = ''/);
      expect(w.header, w.name).toMatch(/\blanguage plpgsql\b/);
      expect(w.header, w.name).not.toMatch(/\b(stable|immutable)\b/);
    }
  });

  it('each wrapper starts with the service_role guard that raises TT_FORBIDDEN (worker_only) through app.fail', () => {
    for (const w of wrappers) {
      const body = norm(w.body).replace(/^declare[\s\S]*?\bbegin\b/, 'begin');
      expect(body.startsWith(norm(`begin ${GUARD} perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only')); end if;`)), w.name).toBe(true);
    }
  });

  for (const [wrapperName, [schema, internalName]] of Object.entries(PASSTHROUGH_TARGETS)) {
    describe(`public.${wrapperName} -> ${schema}.${internalName}`, () => {
      const w = wrappers.find((x) => x.name === wrapperName);
      const internal = latest(schema, internalName);

      it('wraps an existing internal function with identical parameter names, types, defaults and return type', () => {
        expect(w, 'wrapper').toBeDefined();
        expect(internal, 'internal function').toBeDefined();
        expect(w!.params).toEqual(internal!.params);
        expect(w!.returns).toBe(internal!.returns);
        // The internal function must have been originally defined before the wrapper file.
        // A corrective replacement (CREATE OR REPLACE) in a later migration keeps the same
        // signature, so we check that any definition of it exists before the wrapper.
        const anyBefore = allDefs.some((d) => d.schema === schema && d.name === internalName && d.file < WRAPPER_FILE);
        expect(anyBefore, `${schema}.${internalName} must have a definition before ${WRAPPER_FILE}`).toBe(true);
      });

      it('calls exactly one schema-qualified function (the internal one) with the parameters in order', () => {
        const body = norm(w!.body).replace(/app\.fail\(/g, 'FAIL(');
        const calls2 = [...body.matchAll(/\b(private|app|public|auth)\.(\w+)\s*\(([^)]*)\)/g)].filter((m) => !(m[1] === 'auth' && m[2] === 'jwt'));
        expect(calls2.map((m) => `${m[1]}.${m[2]}`)).toEqual([`${schema}.${internalName}`]);
        expect(calls2[0]![3]!.split(',').map((a) => a.trim()).filter(Boolean)).toEqual(w!.params.map((p) => p.name));
      });

      it('has no other statement than the guard and the single call', () => {
        const body = norm(w!.body);
        const call = new RegExp(`^begin ${GUARD.replace(/[.()|]/g, '\\$&')} perform app\\.fail\\([^;]*\\); end if; (return|return query select \\* from|perform) ${schema}\\.${internalName}\\([^)]*\\); end$`);
        expect(body.replace(/\s*;\s*$/, '')).toMatch(call);
      });
    });
  }

  it('worker_audit_source_fetch writes one fixed-shape audit row through app.audit only', () => {
    const w = wrappers.find((x) => x.name === 'worker_audit_source_fetch')!;
    expect(w.params).toEqual([
      { name: 'p_source_card_id', type: 'uuid', def: null },
      { name: 'p_outcome', type: 'text', def: null },
      { name: 'p_metadata', type: 'jsonb', def: "'{}'::jsonb" },
    ]);
    expect(w.returns).toBe('void');
    const body = norm(w.body);
    expect(body).toContain("p_outcome <> all (array['network_error'])");
    expect(body).toContain("k.key <> all (array['category', 'scheme', 'hostname', 'at'])");
    expect(body).toContain('length(v_meta::text) > 1024');
    expect(body).toContain("perform app.audit('source_metadata.' || p_outcome, 'source_cards', p_source_card_id, v_meta, 'system', v_sandbox);");
    expect([...body.matchAll(/\bapp\.audit\(/g)]).toHaveLength(1);
    const app = latest('app', 'audit')!;
    expect(app.params.map((p) => p.type)).toEqual(['text', 'text', 'uuid', 'jsonb', 'text', 'uuid']);
  });

  it('each wrapper revokes from public, anon, authenticated and grants EXECUTE to service_role only', () => {
    const grants = [...sql.matchAll(/\bgrant\b[^;]*;/gi)].map((m) => norm(m[0]));
    const revokes = [...sql.matchAll(/\brevoke\b[^;]*;/gi)].map((m) => norm(m[0]));
    expect(grants).toHaveLength(wrappers.length);
    expect(revokes).toHaveLength(wrappers.length);
    for (const w of wrappers) {
      const sig = `public.${w.name}(${w.params.map((p) => p.type).join(', ')})`;
      expect(revokes, w.name).toContain(`revoke all on function ${sig} from public, anon, authenticated;`);
      expect(grants, w.name).toContain(`grant execute on function ${sig} to service_role;`);
    }
  });

  it('adds no schema grant, no schema change, no dynamic SQL and no default-privilege change', () => {
    expect(sql).not.toMatch(/grant\s+usage\s+on\s+schema/i);
    expect(sql).not.toMatch(/\b(create|alter|drop)\s+schema\b/i);
    expect(sql).not.toMatch(/alter\s+default\s+privileges/i);
    expect(sql).not.toMatch(/\bformat\s*\(/i);
    expect(sql).not.toMatch(/\bexecute\s+(?!on\b)/i);
    expect(sql).not.toMatch(/\b(insert\s+into|update\s+\w|delete\s+from|truncate|drop\s+(table|function))\b/i);
  });

  it('keeps the postgres-only precondition block of the earlier migrations', () => {
    expect(sql).toMatch(/IF current_user <> 'postgres' THEN/);
  });

  it('migrations 0001 to 0029 define no public.worker_* function (no collision, no edit needed)', () => {
    const earlier = allDefs.filter((d) => d.file !== WRAPPER_FILE && d.schema === 'public' && d.name.startsWith('worker_'));
    expect(earlier).toEqual([]);
  });
});
