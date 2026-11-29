// src/domain/security/demoClone.static.test.ts
// Static verifier for app.clone_template_into_sandbox (KH-9, KH-10, KH-11, KH-12).
// Verifies SQL migration statements and seed files against schema, enum labels, and consistency rules.

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const migrationsDir = path.join(root, 'supabase', 'migrations');
const seedDir = path.join(root, 'supabase', 'seed');
const templateSeed = path.join(seedDir, 'template.sql');

function readSqlFiles(dir: string): string {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  return files.map((f) => fs.readFileSync(path.join(dir, f), 'utf-8')).join('\n');
}

export function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\r\n]*/g, '');
}

type InsertStmt = { table: string; columns: string[]; rows: string[][]; index: number };

function splitTopLevel(str: string, sep = ','): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  let inSingle = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inSingle) {
      cur += ch;
      if (ch === "'" && str[i + 1] === "'") {
        cur += "'";
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      cur += ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function parseInserts(sql: string): InsertStmt[] {
  const clean = stripSqlComments(sql);
  const re = /insert\s+into\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(([^)]+)\)\s*values\s*([\s\S]*?)(?:\s+on\s+conflict|\s+returning|\s*;)/gi;
  const results: InsertStmt[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const table = (m[1] ?? '').toLowerCase();
    const columns = (m[2] ?? '').split(',').map((c) => c.trim().toLowerCase());
    const valuesPart = (m[3] ?? '').trim();
    const tupleTexts = splitTopLevel(valuesPart, ',');
    const rows = tupleTexts.map((t) => {
      const inner = t.trim().replace(/^\(/, '').replace(/\)$/, '');
      return splitTopLevel(inner, ',');
    });
    results.push({ table, columns, rows, index: m.index });
  }
  return results;
}

describe('Schema & enum probe against migrations', () => {
  const allMigrations = stripSqlComments(readSqlFiles(migrationsDir));

  function buildSchemaIndex(sql: string) {
    const tables = new Map<string, Set<string>>();
    const enums = new Map<string, Set<string>>();

    const enumRe = /create\s+type\s+(?:app\.)?([a-z_][a-z0-9_]*)\s+as\s+enum\s*\(([^)]+)\)/gi;
    let em: RegExpExecArray | null;
    while ((em = enumRe.exec(sql)) !== null) {
      const vals = splitTopLevel(em[2] ?? '', ',').map((v) => v.replace(/^'|'$/g, '').trim());
      enums.set((em[1] ?? '').toLowerCase(), new Set(vals));
    }

    const tblRe = /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.|private\.|app\.)?([a-z_][a-z0-9_]*)\s*\(([\s\S]*?)\)\s*;/gi;
    let tm: RegExpExecArray | null;
    while ((tm = tblRe.exec(sql)) !== null) {
      const name = (tm[1] ?? '').toLowerCase();
      const body = tm[2] ?? '';
      const cols = tables.get(name) ?? new Set<string>();
      for (const line of splitTopLevel(body, ',')) {
        const trimmed = line.trim();
        if (/^(?:constraint|primary\s+key|unique|foreign\s+key|check)\b/i.test(trimmed)) continue;
        const colMatch = /^([a-z_][a-z0-9_]*)\s+/i.exec(trimmed);
        if (colMatch?.[1]) cols.add(colMatch[1].toLowerCase());
      }
      tables.set(name, cols);
    }

    const alterRe = /alter\s+table\s+(?:if\s+exists\s+)?(?:public\.|private\.|app\.)?([a-z_][a-z0-9_]*)\s+add\s+(?:column\s+(?:if\s+not\s+exists\s+)?)?([a-z_][a-z0-9_]*)\s+/gi;
    let am: RegExpExecArray | null;
    while ((am = alterRe.exec(sql)) !== null) {
      const tableName = (am[1] ?? '').toLowerCase();
      const colName = (am[2] ?? '').toLowerCase();
      const cols = tables.get(tableName) ?? new Set<string>();
      cols.add(colName);
      tables.set(tableName, cols);
    }

    return { tables, enums };
  }

  const schema = buildSchemaIndex(allMigrations);

  function probe(sql: string, checkTypes = true): string {
    const clean = stripSqlComments(sql);
    const errors: string[] = [];

    for (const ins of parseInserts(clean)) {
      const cols = schema.tables.get(ins.table);
      if (!cols) {
        errors.push(`table ${ins.table} is not created by any migration`);
        continue;
      }
      for (const c of ins.columns) {
        if (!cols.has(c)) errors.push(`column ${ins.table}.${c} does not exist`);
      }
      if (ins.table === 'capsule_contract_versions') {
        const atIdx = ins.columns.indexOf('allowed_types');
        if (atIdx >= 0) {
          const valid = schema.enums.get('contribution_type') ?? new Set<string>();
          for (const row of ins.rows) {
            const val = row[atIdx] ?? '';
            const match = /\{([^}]*)\}/.exec(val);
            if (match?.[1]) {
              for (const item of match[1].split(',').map((s) => s.trim()).filter(Boolean)) {
                if (!valid.has(item)) errors.push(`allowed_types: '${item}' is not a label of app.contribution_type`);
              }
            }
          }
        }
      }
    }

    if (checkTypes) {
      const pubCast = /::public\.([a-z_][a-z0-9_]*)/gi;
      let pm: RegExpExecArray | null;
      while ((pm = pubCast.exec(clean)) !== null) {
        errors.push(`::public.${pm[1] ?? ''} is not a type created by any migration`);
      }

      const appCast = /'([^']*)'\s*::\s*app\.([a-z_][a-z0-9_]*)/gi;
      let acm: RegExpExecArray | null;
      while ((acm = appCast.exec(clean)) !== null) {
        const enumName = acm[2] ?? '';
        const enumVal = acm[1] ?? '';
        const set = schema.enums.get(enumName.toLowerCase());
        if (set && !set.has(enumVal)) {
          errors.push(`'${enumVal}' is not a label of app.${enumName}`);
        }
      }
    }

    return errors.join('; ');
  }

  it('showcase.sql passes schema & enum probe cleanly', () => {
    const showcase = fs.readFileSync(path.join(seedDir, 'showcase.sql'), 'utf-8');
    expect(probe(showcase)).toBe('');
  });

  it('template.sql passes schema & enum probe cleanly', () => {
    const template = fs.readFileSync(templateSeed, 'utf-8');
    expect(probe(template)).toBe('');
  });

  it('0028_demo_sandbox_rpcs.sql clone_template_into_sandbox passes schema & enum probe', () => {
    const m28 = fs.readFileSync(path.join(migrationsDir, '0028_demo_sandbox_rpcs.sql'), 'utf-8');
    expect(probe(m28)).toBe('');
  });

  it('self-checks detect missing tables, invalid public casts, invalid allowed_types, and allow valid app casts', () => {
    expect(probe("insert into public.no_such_table (a) values (1);")).toMatch(/table is not created by any migration/);
    expect(probe("select 'P1Y'::public.opening_horizon;")).toMatch(/::public\.opening_horizon is not a type created by any migration/);
    expect(probe("select '{text,audio}'::text; insert into public.capsule_contract_versions (capsule_id, allowed_types) values (1, '{text,audio}');", false)).toMatch(/allowed_types: 'audio' is not a label/);
    expect(probe("select 'x'::text; select 'sports'::app.event_category, 'prediction'::app.event_record_kind;")).toBe('');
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

  it('both seeds define the same six persona profiles (same ids, kind demo_persona, handles, names, bios) in scope showcase', () => {
    const a = personaRows(showcase);
    const b = personaRows(template);
    expect(a.length).toBe(6);
    expect(a).toEqual(b);
    expect(a.every((r) => r.includes("'demo_persona'"))).toBe(true);
    const handles = a.map((r) => r.split('|')[2] ?? '');
    expect(new Set(handles).size).toBe(handles.length);
    for (const h of handles) expect(h.replace(/'/g, '')).toMatch(/^[a-z0-9_]{3,30}$/);
    for (const id of [
      '00000000-0000-0000-0001-000000000001',
      '00000000-0000-0000-0001-000000000002',
      '00000000-0000-0000-0001-000000000003',
      '00000000-0000-0000-0001-000000000004',
      '00000000-0000-0000-0001-000000000005',
      '00000000-0000-0000-0001-000000000006',
    ]) {
      expect(showcase).toContain(`'${id}'::uuid`);
      expect(template).toContain(`'${id}'::uuid`);
    }
  });

  it('the showcase has rich Req 20.1 content: labelled paired snapshots, additional capsules, canonical contracts, frozen rosters, an early-open request with vote, 3 events with 9 records, 2 presentations with perspectives, and annual items', () => {
    const inserts = parseInserts(showcase);
    const rowsOf = (t: string) => inserts.filter((i) => i.table === t).reduce((n, i) => n + i.rows.length, 0);
    expect(rowsOf('capsules')).toBe(5); // Before/After group snapshots + Kelp group OPENED + Microgrid personal SEALED + Annual 2026
    expect(showcase).toMatch(/'SEALED'[^;]*'Before opening'/);
    expect(showcase).toMatch(/'OPENED'[^;]*'After opening'/);
    expect(showcase.match(/showcase_group_key/g)!.length).toBe(2); // the two paired group snapshots share the key
    expect(rowsOf('capsule_contract_versions')).toBe(3);
    expect(showcase).toMatch(/app\.contract_canonical_text\(/);
    expect(showcase).toMatch(/sha256\(convert_to\(v_contract_text, 'UTF8'\)\)/);
    expect(rowsOf('capsule_members')).toBe(9);
    expect(rowsOf('capsule_roster_snapshots')).toBe(9);
    expect(rowsOf('contract_acceptances')).toBe(9);
    expect(rowsOf('early_open_requests')).toBe(1);
    expect(rowsOf('early_open_votes')).toBeGreaterThanOrEqual(1);
    expect(rowsOf('events')).toBe(3);
    expect(showcase).toMatch(/snapshot_phase, snapshot_label/);
    const records = inserts.find((i) => i.table === 'event_records')!;
    const kindIdx = records.columns.indexOf('kind');
    const kinds = records.rows.map((r) => (r[kindIdx] ?? '').trim());
    expect(kinds).toHaveLength(9);
    expect(new Set(kinds)).toEqual(new Set(["'prediction'", "'live_experience'", "'event_reflection'"]));
    const phaseIdx = records.columns.indexOf('snapshot_phase');
    const phases = records.rows.map((r) => (r[phaseIdx] ?? '').trim());
    expect(new Set(phases)).toEqual(new Set(["'BEFORE'", "'DURING'", "'AFTER'"]));
    expect(rowsOf('then_now_presentations')).toBe(2);
    expect((showcase.match(/jsonb_build_object\('sourceRef'/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(showcase).toMatch(/true, 'showcase'\s*\)\s*on conflict \(id\)/); // is_demo_content = true on presentations
    expect(rowsOf('contribution_reflections')).toBeGreaterThanOrEqual(3);
    expect(rowsOf('annual_records')).toBe(1);
    expect(rowsOf('annual_record_items')).toBeGreaterThanOrEqual(5);
  });

  it('the showcase writes only showcase-scope rows, never a sandbox id, and runs inside the demo_seed token window', () => {
    expect(showcase).not.toMatch(/\bsandbox_id\b/);
    expect(showcase).not.toMatch(/'(?:template|sandbox|none)'/);
    const enable = showcase.indexOf("enable_exception('demo_seed')");
    expect(enable).toBeGreaterThan(-1);
    expect(enable).toBeLessThan(showcase.search(/insert\s+into\s+public\./i));
    expect(showcase.indexOf("disable_exception('demo_seed')")).toBeGreaterThan(showcase.lastIndexOf('insert into public.'));
  });

  it('keeps the Kelp capsule lifecycle in chronological order', () => {
    const capsules = parseInserts(showcase).filter((insert) => insert.table === 'capsules');
    const kelpInsert = capsules.find((insert) => {
      const titleIdx = insert.columns.indexOf('title');
      return insert.rows.some((row) => (row[titleIdx] ?? '').includes('Pacific Kelp Reef Recovery Pact'));
    })!;
    const titleIdx = kelpInsert.columns.indexOf('title');
    const createdIdx = kelpInsert.columns.indexOf('created_at');
    const sealedIdx = kelpInsert.columns.indexOf('sealed_at');
    const openedIdx = kelpInsert.columns.indexOf('opened_at');
    const kelp = kelpInsert.rows.find((row) => (row[titleIdx] ?? '').includes('Pacific Kelp Reef Recovery Pact'))!;

    expect((kelp[createdIdx] ?? '').trim()).toBe('v_filling_started');
    expect((kelp[sealedIdx] ?? '').trim()).toBe('v_sealed_at');
    expect((kelp[openedIdx] ?? '').trim()).toBe('v_opens_at');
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
