// Pure reference-predicate property tests; not a comparison with the SQL RPC (that comparison is DEFERRED with
// the database tests, Req 23.50).
//
// Property 32: Input validators agree with their reference predicates.
// **Validates: Requirements 2.2, 2.8, 2.9, 2.10, 2.11**
//
// Each oracle below is written independently of src/domain/validation/reference.ts (no shared regex, no shared
// helper); the password oracle counts bytes with Buffer.byteLength, which only exists in the test environment.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { validateHandle, validateProfileEdit, validateSignUp } from './index';

const PARAMS = { numRuns: 200, seed: 20261204 } as const;

const cpLength = (s: string): number => Array.from(s).length;

// ---------- handle ----------
function handleOracle(h: string): boolean {
  const chars = Array.from(h);
  if (chars.length < 3 || chars.length > 30) return false;
  return chars.every((c) => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c === '_');
}

const HANDLE_ALPHABET = ['a', 'z', '0', '9', '_', 'A', '-', ' ', 'é', '\n', '.'];
const handleArb = fc.oneof(
  fc.array(fc.constantFrom(...HANDLE_ALPHABET), { maxLength: 34 }).map((a) => a.join('')),
  fc.array(fc.constantFrom('a', 'b', '0', '_'), { minLength: 0, maxLength: 34 }).map((a) => a.join('')),
);

// ---------- email ----------
const LOCAL_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&'*+/=?^_`{|}~-";
function emailFormatOracle(e: string): boolean {
  const at = e.split('@');
  if (at.length !== 2) return false;
  const [local, domain] = at as [string, string];
  const atoms = local.split('.');
  if (atoms.some((a) => a === '' || Array.from(a).some((c) => !LOCAL_CHARS.includes(c)))) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  return labels.every((l) => {
    if (l === '' || l.startsWith('-') || l.endsWith('-')) return false;
    return Array.from(l).every((c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '-');
  });
}
function emailOracle(e: string): 'ok' | 'length' | 'format' {
  if (cpLength(e) > 254) return 'length';
  return emailFormatOracle(e) ? 'ok' : 'format';
}

const atomArb = fc.array(fc.constantFrom('a', 'b', '1', '+', '_', '-', '.', ' ', 'é'), { minLength: 0, maxLength: 5 }).map((a) => a.join(''));
const labelArb = fc.array(fc.constantFrom('a', 'b', '1', '-', '_'), { minLength: 0, maxLength: 4 }).map((a) => a.join(''));
const structuredEmailArb = fc
  .record({
    local: fc.array(atomArb, { minLength: 1, maxLength: 3 }).map((p) => p.join('.')),
    domain: fc.array(labelArb, { minLength: 1, maxLength: 3 }).map((p) => p.join('.')),
    ats: fc.constantFrom('@', '@', '@', '@', '', '@@'),
  })
  .map(({ local, domain, ats }) => `${local}${ats}${domain}`);
// Total length 250 to 260 around the 254 limit (valid format, ASCII).
const boundaryEmailArb = fc.integer({ min: 250, max: 260 }).map((total) => `${'a'.repeat(total - 5)}@b.co`);
const emailArb = fc.oneof(structuredEmailArb, boundaryEmailArb, fc.string({ maxLength: 20 }));

// ---------- password ----------
function passwordOracle(pw: string): boolean {
  return cpLength(pw) >= 8 && Buffer.byteLength(pw, 'utf8') <= 72;
}
// 1-byte, 2-byte, 3-byte and 4-byte characters.
const passwordArb = fc
  .array(fc.constantFrom('a', 'é', '€', '😀'), { maxLength: 80 })
  .map((a) => a.join(''));
// Biased to the boundaries: 20 to 76 bytes of one or two kinds.
const boundaryPasswordArb = fc
  .record({ unit: fc.constantFrom('a', 'é', '€', '😀'), n: fc.integer({ min: 5, max: 80 }), tail: fc.integer({ min: 0, max: 3 }) })
  .map(({ unit, n, tail }) => unit.repeat(n) + 'x'.repeat(tail));

// ---------- display name, bio ----------
function asciiTrim(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && s[start] === ' ') start += 1;
  while (end > start && s[end - 1] === ' ') end -= 1;
  return s.slice(start, end);
}
const nameArb = fc.record({
  pad: fc.constantFrom('', ' ', '   '),
  body: fc.array(fc.constantFrom('a', 'é', '😀', ' '), { maxLength: 54 }).map((a) => a.join('')),
  pad2: fc.constantFrom('', ' ', '  '),
});
const bioArb = fc
  .record({ unit: fc.constantFrom('b', '😀'), n: fc.integer({ min: 270, max: 290 }) })
  .map(({ unit, n }) => unit.repeat(n));

// ---------- theme ----------
const themeArb = fc.oneof(fc.constantFrom('system', 'light', 'dark'), fc.constantFrom('Light', 'DARK', 'sepia', '', ' system'), fc.string({ maxLength: 8 }));

// ---------- avatar path ----------
function isUuid(s: string): boolean {
  if (s.length !== 36) return false;
  return Array.from(s).every((c, i) =>
    i === 8 || i === 13 || i === 18 || i === 23 ? c === '-' : (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'),
  );
}
function avatarOracle(p: string): boolean {
  if (p === '') return true;
  const parts = p.split('/');
  if (parts.length !== 2) return false;
  const [uid, file] = parts as [string, string];
  const dot = file.lastIndexOf('.');
  if (dot < 0) return false;
  return isUuid(uid) && isUuid(file.slice(0, dot)) && ['jpg', 'jpeg', 'png', 'webp'].includes(file.slice(dot + 1));
}
const avatarArb = fc.oneof(
  fc.record({
    uid: fc.oneof(fc.uuid(), fc.uuid().map((u) => u.toUpperCase()), fc.constant('not-a-uuid')),
    obj: fc.oneof(fc.uuid(), fc.uuid().map((u) => u.slice(1))),
    ext: fc.constantFrom('jpg', 'jpeg', 'png', 'webp', 'gif', 'PNG', ''),
    sep: fc.constantFrom('/', '/', '/', '\\', '//'),
  }).map(({ uid, obj, ext, sep }) => `${uid}${sep}${obj}.${ext}`),
  fc.constantFrom('', '/', 'a', '../x/y.png'),
);

describe('Property 32: validators agree with their reference predicates', () => {
  it('validateHandle accepts exactly the 3 to 30 character [a-z0-9_] strings', () => {
    fc.assert(
      fc.property(handleArb, (h) => {
        expect(validateHandle(h) === 'ok').toBe(handleOracle(h));
      }),
      PARAMS,
    );
  });

  it('validateSignUp email result matches the length and format predicate', () => {
    fc.assert(
      fc.property(emailArb, (e) => {
        const r = validateSignUp(e, 'password1');
        const expected = emailOracle(e);
        if (expected === 'ok') expect(r.ok).toBe(true);
        else expect(r).toEqual({ ok: false, errors: { email: expected } });
      }),
      PARAMS,
    );
  });

  it('validateSignUp password result matches 8 code points minimum and 72 UTF-8 bytes maximum', () => {
    fc.assert(
      fc.property(fc.oneof(passwordArb, boundaryPasswordArb), (pw) => {
        const r = validateSignUp('a@b.co', pw);
        if (passwordOracle(pw)) expect(r.ok).toBe(true);
        else expect(r).toEqual({ ok: false, errors: { password: 'length' } });
      }),
      PARAMS,
    );
  });

  it('display name is accepted exactly when its space-trimmed length is 1 to 50 code points', () => {
    fc.assert(
      fc.property(nameArb, ({ pad, body, pad2 }) => {
        const name = `${pad}${body}${pad2}`;
        const trimmed = asciiTrim(name);
        const r = validateProfileEdit({ displayName: name });
        if (cpLength(trimmed) >= 1 && cpLength(trimmed) <= 50) {
          expect(r).toEqual({ ok: true, value: { displayName: trimmed } });
        } else {
          expect(r).toEqual({ ok: false, errors: { displayName: 'length' } });
        }
      }),
      PARAMS,
    );
  });

  it('bio is accepted exactly when it has at most 280 code points', () => {
    fc.assert(
      fc.property(bioArb, (bio) => {
        const r = validateProfileEdit({ bio });
        if (cpLength(bio) <= 280) expect(r.ok).toBe(true);
        else expect(r).toEqual({ ok: false, errors: { bio: 'length' } });
      }),
      PARAMS,
    );
  });

  it('theme is accepted exactly when it is system, light or dark', () => {
    fc.assert(
      fc.property(themeArb, (theme) => {
        const r = validateProfileEdit({ theme });
        if (theme === 'system' || theme === 'light' || theme === 'dark') expect(r.ok).toBe(true);
        else expect(r).toEqual({ ok: false, errors: { theme: 'invalid' } });
      }),
      PARAMS,
    );
  });

  it('avatar path is accepted exactly when empty or <uuid>/<uuid>.<jpg|jpeg|png|webp> in lowercase hex', () => {
    fc.assert(
      fc.property(avatarArb, (avatarPath) => {
        const r = validateProfileEdit({ avatarPath });
        if (avatarOracle(avatarPath)) expect(r.ok).toBe(true);
        else expect(r).toEqual({ ok: false, errors: { avatarPath: 'path' } });
      }),
      PARAMS,
    );
  });
});
