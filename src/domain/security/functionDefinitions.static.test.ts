// src/domain/security/functionDefinitions.static.test.ts
// Static check (final remediation, findings B and C): a function may be defined again in a later migration only as a documented, signature-identical CREATE OR REPLACE;
// no overload may appear next to an older definition (an extra overload with defaults makes calls ambiguous); internal functions carry no API grant.
// Reads the migration files only (no database). SQL comments are stripped before matching. Requirements: 12.28, 27.2, 27.38, 23.50.

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const migrationsDir = path.resolve(process.cwd(), 'supabase/migrations');

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

const migrations = fs
  .readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((file) => ({ file, raw: fs.readFileSync(path.join(migrationsDir, file), 'utf-8') }))
  .map((m) => ({ ...m, sql: stripSqlComments(m.raw) }));

/** Index of the matching close parenthesis for the open parenthesis at `open`. */
function closeParen(sql: string, open: number): number {
  let depth = 0;
  let inString = false;
  for (let i = open; i < sql.length; i++) {
    const ch = sql[i];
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
      if (ch === '(' || ch === '[') depth++;
      if (ch === ')' || ch === ']') depth--;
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

/** Normalised argument type list: parameter names, modes and defaults removed. */
function argumentTypes(argList: string): string[] {
  return splitTopLevel(argList)
    .map((a) => a.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((a) => a.replace(/\s+default\s+[\s\S]*$/i, '').replace(/\s*=\s*[\s\S]*$/, '').replace(/^(?:in|inout|variadic)\s+/i, ''))
    .map((a) => {
      const tokens = a.split(' ');
      return (tokens.length >= 2 ? tokens.slice(1).join(' ') : tokens[0]!).toLowerCase();
    });
}

interface Event {
  kind: 'create' | 'drop';
  name: string;
  signature: string;
  argc: number;
  hasDefaults: boolean;
  file: string;
}

const events: Event[] = [];
for (const m of migrations) {
  const re = /\b(create\s+(?:or\s+replace\s+)?function|drop\s+function(?:\s+if\s+exists)?)\s+((?:public|app|private|extensions)\.\w+)\s*\(/gi;
  let hit: RegExpExecArray | null;
  while ((hit = re.exec(m.sql))) {
    const open = hit.index + hit[0].length - 1;
    const close = closeParen(m.sql, open);
    if (close < 0) continue;
    const inner = m.sql.slice(open + 1, close);
    const types = argumentTypes(inner);
    events.push({
      kind: /^create/i.test(hit[1]!) ? 'create' : 'drop',
      name: hit[2]!.toLowerCase(),
      signature: `${hit[2]!.toLowerCase()}(${types.join(', ')})`,
      argc: types.length,
      hasDefaults: /\bdefault\b/i.test(inner),
      file: m.file,
    });
  }
}

/** Signatures defined in more than one migration file, with the files in order. */
function multiDefinitions(): Map<string, string[]> {
  const bySig = new Map<string, string[]>();
  for (const e of events.filter((x) => x.kind === 'create')) {
    const files = bySig.get(e.signature) ?? [];
    if (!files.includes(e.file)) files.push(e.file);
    bySig.set(e.signature, files);
  }
  return new Map([...bySig].filter(([, files]) => files.length > 1));
}

/** Documented replacements: signature -> [replaced file prefix, replacing file prefix]. Every other redefinition across migrations fails the test. */
const DOCUMENTED_REPLACEMENTS: Record<string, [string, string]> = {
  'app.materialize_capsule(uuid)': ['0009', '0016'],
  'public.cancel_capsule(uuid)': ['0009', '0016'],
  'public.get_capsule_overview(uuid)': ['0011', '0015'],
  'public.add_contribution(uuid, app.contribution_type, text, text, text, jsonb, uuid)': ['0010', '0025'],
};

/**
 * Corrective replacements of already-applied migrations (2026-11-23): signature -> [replaced file prefix, corrective file prefix]. The replaced file is
 * applied and must not be edited, so no "REPLACED by" note is required there; the corrective file must name the replaced migration and the function.
 */
const CORRECTIVE_REPLACEMENTS: Record<string, string[]> = {
  'app.on_auth_user_created()': ['0007', '0032', '0047'],
  'public.create_personal_capsule(text, text, app.filling_window, app.opening_horizon, uuid)': ['0009', '0033', '0035'],
  'public.get_capsule_overview(uuid)': ['0015', '0033'],
  'public.vote_early_open_request(uuid, app.vote_decision)': ['0017', '0034'],
  'public.get_early_open_status(uuid)': ['0017', '0034'],
  'public.cancel_capsule(uuid)': ['0016', '0036', '0041'],
  'public.list_my_group_capsules()': ['0040', '0043'],
  'app.materialize_sandbox(uuid)': ['0028', '0045', '0046'],
  'public.demo_simulate_vote(uuid, uuid, uuid, text)': ['0028', '0048'],
  'public.get_timeline(text, text, int)': ['0011', '0049'],
  'private.process_due_transitions(int)': ['0018', '0050'],
};

/** Qualified names that legitimately have more than one live overload (none today). */
const ALLOWED_OVERLOADS: string[] = [];

describe('function definitions across migrations', () => {
  it('parses a realistic number of definitions', () => {
    expect(events.filter((e) => e.kind === 'create').length).toBeGreaterThan(100);
  });

  it('argumentTypes drops names, modes and defaults', () => {
    expect(argumentTypes("p_capsule_id uuid, p_type app.contribution_type, p_text text default null, p_x int = 3")).toEqual(['uuid', 'app.contribution_type', 'text', 'int']);
    expect(argumentTypes('')).toEqual([]);
    expect(argumentTypes('c public.capsules')).toEqual(['public.capsules']);
  });

  it('every function defined in more than one migration is a documented replacement', () => {
    const found = [...multiDefinitions()].map(([sig, files]) => ({ sig, prefixes: files.map((f) => f.slice(0, 4)) }));
    const sigs = new Set([...Object.keys(DOCUMENTED_REPLACEMENTS), ...Object.keys(CORRECTIVE_REPLACEMENTS)]);
    const documented = [...sigs].map((sig) => ({
      sig,
      prefixes: [...new Set([...(DOCUMENTED_REPLACEMENTS[sig] ?? []), ...(CORRECTIVE_REPLACEMENTS[sig] ?? [])])].sort(),
    }));
    const sort = <T extends { sig: string }>(x: T[]) => [...x].sort((a, b) => a.sig.localeCompare(b.sig));
    expect(sort(found)).toEqual(sort(documented));
  });

  it('a replacing definition has exactly the argument list of the replaced one (CREATE OR REPLACE, not an overload)', () => {
    for (const [sig, [oldPrefix, newPrefix]] of Object.entries(DOCUMENTED_REPLACEMENTS)) {
      const defs = events.filter((e) => e.kind === 'create' && e.signature === sig);
      expect(defs.map((d) => d.file.slice(0, 4)).slice(0, 2), sig).toEqual([oldPrefix, newPrefix]);
      const name = sig.slice(0, sig.indexOf('('));
      const sameName = events.filter((e) => e.kind === 'create' && e.name === name && (e.file.startsWith(oldPrefix) || e.file.startsWith(newPrefix)));
      expect(new Set(sameName.map((e) => e.signature)).size, `${name} must have a single signature in ${oldPrefix} and ${newPrefix}`).toBe(1);
      const newer = migrations.find((m) => m.file.startsWith(newPrefix))!;
      expect(newer.sql, `${newPrefix} must use create or replace for ${name}`).toMatch(
        new RegExp(`create\\s+or\\s+replace\\s+function\\s+${name.replace(/\./g, '\\.')}\\s*\\(`, 'i'),
      );
    }
  });

  it('the replaced definition names its replacement in a header note and the replacing file restates the grants', () => {
    for (const [sig, [oldPrefix, newPrefix]] of Object.entries(DOCUMENTED_REPLACEMENTS)) {
      const name = sig.slice(0, sig.indexOf('('));
      const older = migrations.find((m) => m.file.startsWith(oldPrefix))!;
      const newer = migrations.find((m) => m.file.startsWith(newPrefix))!;
      const note = new RegExp(`REPLACED by ${newer.file.replace('.', '\\.')}`);
      expect(note.test(older.raw), `${older.file} header must say it is REPLACED by ${newer.file} (${name})`).toBe(true);
      expect(newer.sql, `${newer.file} must revoke API access on ${name}`).toMatch(
        new RegExp(`revoke\\s+all\\s+on\\s+function\\s+${name.replace(/\./g, '\\.')}\\s*\\(`, 'i'),
      );
    }
  });

  it('a corrective replacement is the last definition, keeps the argument list, names the replaced migration and restates the revoke', () => {
    for (const [sig, chain] of Object.entries(CORRECTIVE_REPLACEMENTS)) {
      const name = sig.slice(0, sig.indexOf('('));
      const shortName = name.slice(name.indexOf('.') + 1);
      const escaped = name.replace(/\./g, '\\.');
      const defs = events.filter((e) => e.kind === 'create' && e.signature === sig).map((d) => d.file.slice(0, 4));
      expect(defs.slice(-chain.length), `${sig} must end with the corrective chain ${chain.join(' -> ')}`).toEqual(chain);
      const sameName = events.filter((e) => e.kind === 'create' && e.name === name && chain.some((c) => e.file.startsWith(c)));
      expect(new Set(sameName.map((e) => e.signature)).size, `${name} must keep one signature across ${chain.join(', ')}`).toBe(1);
      for (let i = 1; i < chain.length; i++) {
        const fix = migrations.find((m) => m.file.startsWith(chain[i]!))!;
        expect(fix.raw.includes(chain[i - 1]!) && fix.raw.includes(shortName), `${fix.file} must name ${chain[i - 1]} and ${shortName}`).toBe(true);
        expect(fix.sql).toMatch(new RegExp(`create\\s+or\\s+replace\\s+function\\s+${escaped}\\s*\\(`, 'i'));
        expect(fix.sql).toMatch(new RegExp(`revoke\\s+all\\s+on\\s+function\\s+${escaped}\\s*\\(`, 'i'));
      }
    }
  });

  it('no function name has two live overloads (a dropped definition does not count)', () => {
    const live = new Map<string, Event>();
    for (const e of events) {
      if (e.kind === 'create') live.set(e.signature, e);
      else live.delete(e.signature);
    }
    const byName = new Map<string, string[]>();
    for (const e of live.values()) byName.set(e.name, [...(byName.get(e.name) ?? []), e.signature]);
    const overloaded = [...byName].filter(([, sigs]) => sigs.length > 1).map(([name]) => name).filter((n) => !ALLOWED_OVERLOADS.includes(n));
    expect(overloaded).toEqual([]);
  });

  it('app.content_check(text, text) of 0010 is dropped before the 0027 three-argument form is created', () => {
    const drops = events.filter((e) => e.kind === 'drop' && e.signature === 'app.content_check(text, text)');
    expect(drops.map((d) => d.file.slice(0, 4))).toEqual(['0027']);
    const create3 = events.find((e) => e.kind === 'create' && e.signature === 'app.content_check(text, text, int)');
    expect(create3?.file.slice(0, 4)).toBe('0027');
  });
});

describe('internal functions carry no API grant (finding C and related)', () => {
  const all = migrations.map((m) => m.sql).join('\n');
  const internal = [
    'app.enqueue_ai_job(text, uuid, text, text)',
    'app.content_check(text, text, int)',
    'app.content_check_name(text, text, int)',
    'app.capsule_in_public_output(public.capsules)',
    'app.normalize_presentation_section(jsonb)',
  ];
  it.each(internal)('%s is revoked from public, anon and authenticated and never granted', (sig) => {
    const escaped = sig.replace(/[.()]/g, '\\$&').replace(/, /g, ',\\s*');
    expect(all).toMatch(new RegExp(`revoke\\s+all\\s+on\\s+function\\s+${escaped}\\s+from\\s+public,\\s*anon,\\s*authenticated`, 'i'));
    expect(all).not.toMatch(new RegExp(`grant\\s+execute\\s+on\\s+function\\s+${escaped}\\s+to`, 'i'));
  });
});
