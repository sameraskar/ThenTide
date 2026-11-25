// src/domain/security/noClientTableWrites.static.test.ts
// Static check (KH-16): the client never writes a table directly. INSERT/UPDATE/DELETE are revoked from anon and authenticated (0005 and later);
// every write goes through a SECURITY DEFINER RPC (`supabase.rpc(...)`). This test fails on any `.from('<table>').insert|update|upsert|delete(...)`
// in non-test files of src/ and app/. Reads the sources only (no database, no network).
//
// Storage is different: `.storage.from('<bucket>').upload|update|remove|move|copy(...)` is a Storage API call, not a table write. Only the
// established exceptions are allowed (documented below): staging uploads and the avatars policy (0007 `avatars_insert_own`).
// Also asserted: no `.insert(` or `.upsert(` call appears anywhere in non-test src/ or app/ code (catches a query builder kept in a variable).
// Requirements: 27.2, 23.50.

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = process.cwd();

/** Storage writes that are allowed: [file, bucket, method, reason]. Anything else fails the test. */
const STORAGE_WRITE_ALLOW_LIST: ReadonlyArray<readonly [file: string, bucket: string, method: string, reason: string]> = [
  // The bucket is the constant AVATAR_BUCKET = 'avatars' in that file.
  ['src/features/profile/profileApi.ts', 'AVATAR_BUCKET', 'upload', 'Avatar upload into the caller own folder; INSERT policy avatars_insert_own on storage.objects (0007, Req 2.10).'],
  ['src/components/media/ImagePicker.tsx', 'capsule-staging', 'upload', 'Staging upload before finalize_media; storage policy app.staging_upload_allowed (Req 4.8 to 4.10).'],
];

const TABLE_WRITE_METHODS = ['insert', 'update', 'upsert', 'delete'];
const STORAGE_WRITE_METHODS = ['upload', 'update', 'remove', 'move', 'copy', 'createSignedUploadUrl', 'uploadToSignedUrl'];

function stripTsComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{(,])\/\/[^\n]*/g, '$1');
}

function walk(dir: string, out: string[]): void {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.next') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.(ts|tsx)$/.test(e.name) && !/\.test-d\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
}

function skipString(s: string, i: number): number {
  const q = s[i];
  let j = i + 1;
  while (j < s.length && s[j] !== q) {
    if (s[j] === '\\') j++;
    j++;
  }
  return j + 1;
}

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

interface Found {
  file: string;
  line: number;
  /** Literal table or bucket name, or null when the argument is not a string literal. */
  name: string | null;
  /** Raw text of the first argument (an identifier such as a bucket constant, or the quoted literal). */
  arg?: string;
  storage: boolean;
  method: string;
}

const lineOf = (src: string, index: number): number => src.slice(0, index).split('\n').length;

/** Every `.from(<arg>)` chain: its write-like methods. `storage` is true when the chain starts with `.storage.from(`. */
export function scanSource(file: string, raw: string): { writes: Found[]; builderWrites: Found[] } {
  const src = stripTsComments(raw);
  const writes: Found[] = [];
  const builderWrites: Found[] = [];

  for (const m of src.matchAll(/\.from\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = matchParen(src, open);
    if (close < 0) continue;
    const arg = src.slice(open + 1, close).trim();
    const literal = /^(['"`])([^'"`$]*)\1$/.exec(arg);
    const storage = /\.storage\s*$/.test(src.slice(0, m.index ?? 0));
    let i = close + 1;
    for (;;) {
      const rest = /^\s*\.\s*(\w+)/.exec(src.slice(i));
      if (!rest) break;
      const nameEnd = i + rest[0].length;
      if (src[nameEnd] !== '(') break;
      const method = rest[1] as string;
      const methods = storage ? STORAGE_WRITE_METHODS : TABLE_WRITE_METHODS;
      if (methods.includes(method)) {
        writes.push({ file, line: lineOf(src, i), name: literal ? (literal[2] as string) : null, arg, storage, method });
      }
      const end = matchParen(src, nameEnd);
      if (end < 0) break;
      i = end + 1;
    }
  }

  for (const m of src.matchAll(/\.(insert|upsert)\s*\(/g)) {
    builderWrites.push({ file, line: lineOf(src, m.index ?? 0), name: null, storage: false, method: m[1] as string });
  }
  return { writes, builderWrites };
}

function violationsOf(writes: Found[]): string[] {
  const out: string[] = [];
  for (const w of writes) {
    const where = `${w.file}:${w.line}`;
    if (!w.storage) {
      out.push(`${where}: direct table write .from(${w.name === null ? '<dynamic>' : `'${w.name}'`}).${w.method}(); use a SECURITY DEFINER RPC`);
      continue;
    }
    const allowed = STORAGE_WRITE_ALLOW_LIST.some(([f, bucket, method]) => f === w.file && (bucket === w.name || bucket === w.arg) && method === w.method);
    if (!allowed) out.push(`${where}: Storage write .storage.from(${w.name === null ? '<dynamic>' : `'${w.name}'`}).${w.method}() is not in the documented allow-list`);
  }
  return out;
}

describe('no client table writes (static, KH-16)', () => {
  const files: string[] = [];
  walk(path.resolve(root, 'src'), files);
  walk(path.resolve(root, 'app'), files);
  const scanned = files.map((f) => {
    const rel = path.relative(root, f).replace(/\\/g, '/');
    return { rel, ...scanSource(rel, fs.readFileSync(f, 'utf-8')) };
  });
  const allWrites = scanned.flatMap((s) => s.writes);
  const allBuilder = scanned.flatMap((s) => s.builderWrites);

  it('scans a non-trivial set of source files', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("has no .from('<table>').insert/update/upsert/delete in src/ or app/ (non-test)", () => {
    const tableWrites = allWrites.filter((w) => !w.storage);
    expect(violationsOf(tableWrites), 'direct table writes').toEqual([]);
  });

  it('only the documented Storage bucket writes exist, and every allow-list entry is still used', () => {
    const storageWrites = allWrites.filter((w) => w.storage);
    expect(violationsOf(storageWrites)).toEqual([]);
    for (const [file, bucket, method] of STORAGE_WRITE_ALLOW_LIST) {
      expect(
        storageWrites.some((w) => w.file === file && (w.name === bucket || w.arg === bucket) && w.method === method),
        `${file} ${bucket}.${method}`,
      ).toBe(true);
    }
  });

  it('has no .insert( or .upsert( call anywhere in non-test code (a query builder kept in a variable would hide a write)', () => {
    expect(allBuilder.map((w) => `${w.file}:${w.line}: .${w.method}(`)).toEqual([]);
  });

  it('KH-16: acknowledgeEventRoomNotice uses the RPC', () => {
    const src = fs.readFileSync(path.resolve(root, 'src/features/events/eventApi.ts'), 'utf-8');
    expect(src).toContain("rpc('acknowledge_event_room_notice')");
  });

  it('the scanner flags what it must (negative controls)', () => {
    const bad = [
      "await supabase.from('profiles').update({ a: 1 }).eq('id', x);",
      "await supabase\n  .from('capsules')\n  .insert({ a: 1 });",
      'await supabase.from(table).delete().eq("id", x);',
      "await supabase.from('x').upsert({});",
      "await supabase.storage.from('other-bucket').upload(p, f);",
      "await supabase.storage.from('avatars').remove([p]);",
    ];
    const found = bad.flatMap((code, i) => violationsOf(scanSource(`neg${i}.ts`, code).writes));
    expect(found).toHaveLength(6);
    expect(found[2]).toContain('<dynamic>');
    // Reads and allowed Storage calls are not flagged; Set/Map delete is not a table write.
    const good = [
      "await supabase.from('profiles').select('id').eq('id', x);",
      'const next = new Set(a); next.delete(k);',
      "await supabase.rpc('acknowledge_event_room_notice');",
    ];
    expect(good.flatMap((code, i) => violationsOf(scanSource(`pos${i}.ts`, code).writes))).toEqual([]);
    const allowed = scanSource('src/features/profile/profileApi.ts', "await createClient().storage.from(AVATAR_BUCKET).upload(path, file);");
    expect(violationsOf(allowed.writes)).toEqual([]);
  });
});
