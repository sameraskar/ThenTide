// Unit tests for the shared validation module: boundary cases at min-1, min, max, max+1 (Req 2.1, 2.2, 2.8 to 2.11).
import { describe, expect, it } from 'vitest';
import {
  validateHandle,
  validateProfileEdit,
  validateSignUp,
  validateSourceUrl,
} from './index';

const email = (total: number) => `${'a'.repeat(total - '@b.co'.length)}@b.co`;
const UID = '123e4567-e89b-42d3-a456-426614174000';
const OBJ = '223e4567-e89b-42d3-a456-426614174000';

describe('validateSignUp', () => {
  it('accepts an email of exactly 254 characters and rejects 255', () => {
    // local part of 64+ is syntactically tolerated by this pragmatic check; only total length is bounded here
    expect(validateSignUp(email(254), 'password1').ok).toBe(true);
    const r = validateSignUp(email(255), 'password1');
    expect(r).toEqual({ ok: false, errors: { email: 'length' } });
  });

  it('rejects malformed emails with the format code', () => {
    for (const bad of ['', 'plain', 'a@b', '@b.co', 'a@@b.co', 'a b@c.de', 'a..b@c.de', 'a@-b.co']) {
      expect(validateSignUp(bad, 'password1')).toEqual({ ok: false, errors: { email: 'format' } });
    }
    expect(validateSignUp('a.b+tag@example.co.uk', 'password1').ok).toBe(true);
  });

  it('accepts ASCII passwords of 8 to 72 characters and rejects 7 and 73', () => {
    expect(validateSignUp('a@b.co', 'x'.repeat(7))).toEqual({ ok: false, errors: { password: 'length' } });
    expect(validateSignUp('a@b.co', 'x'.repeat(8)).ok).toBe(true);
    expect(validateSignUp('a@b.co', 'x'.repeat(72)).ok).toBe(true);
    expect(validateSignUp('a@b.co', 'x'.repeat(73))).toEqual({ ok: false, errors: { password: 'length' } });
  });

  it('checks the maximum in UTF-8 bytes (bcrypt), not code points', () => {
    const three = '€'; // 3 bytes
    const two = 'é'; // 2 bytes
    // 24 x 3 bytes = 72 bytes exactly: accepted
    expect(validateSignUp('a@b.co', three.repeat(24)).ok).toBe(true);
    // 23 x 3 bytes + 2 ASCII = 71 bytes: accepted
    expect(validateSignUp('a@b.co', three.repeat(23) + 'xx').ok).toBe(true);
    // 25 x 3 bytes = 75 bytes with only 25 code points: rejected
    expect(validateSignUp('a@b.co', three.repeat(25))).toEqual({ ok: false, errors: { password: 'length' } });
    // 36 x 2 bytes = 72 accepted, 37 x 2 bytes = 74 rejected
    expect(validateSignUp('a@b.co', two.repeat(36)).ok).toBe(true);
    expect(validateSignUp('a@b.co', two.repeat(37))).toEqual({ ok: false, errors: { password: 'length' } });
  });

  it('handles 4-byte emoji against the byte maximum', () => {
    expect(validateSignUp('a@b.co', '😀'.repeat(18)).ok).toBe(true); // 72 bytes
    expect(validateSignUp('a@b.co', '😀'.repeat(19))).toEqual({ ok: false, errors: { password: 'length' } }); // 76 bytes
    expect(validateSignUp('a@b.co', '😀'.repeat(73)).ok).toBe(false);
  });

  it('keeps the minimum at 8 characters (code points), not bytes', () => {
    expect(validateSignUp('a@b.co', 'é'.repeat(8)).ok).toBe(true); // 8 code points, 16 bytes
    expect(validateSignUp('a@b.co', 'é'.repeat(7))).toEqual({ ok: false, errors: { password: 'length' } }); // 14 bytes
    expect(validateSignUp('a@b.co', '😀'.repeat(7))).toEqual({ ok: false, errors: { password: 'length' } }); // 28 bytes
    expect(validateSignUp('a@b.co', '😀'.repeat(8)).ok).toBe(true); // 32 bytes
  });

  it('reports both invalid fields together', () => {
    expect(validateSignUp('nope', 'short')).toEqual({
      ok: false,
      errors: { email: 'format', password: 'length' },
    });
  });
});

describe('validateHandle', () => {
  it('enforces length 3 to 30', () => {
    expect(validateHandle('ab')).toBe('format');
    expect(validateHandle('abc')).toBe('ok');
    expect(validateHandle('a'.repeat(30))).toBe('ok');
    expect(validateHandle('a'.repeat(31))).toBe('format');
  });

  it('enforces the character set', () => {
    expect(validateHandle('a_b9')).toBe('ok');
    for (const bad of ['Abc', 'a-b', 'a b', 'abc\n', 'ábc', '']) expect(validateHandle(bad)).toBe('format');
  });
});

describe('validateProfileEdit', () => {
  it('accepts an empty edit (keep everything)', () => {
    expect(validateProfileEdit({})).toEqual({ ok: true, value: {} });
  });

  it('bounds the display name to 1 to 50 after trimming', () => {
    expect(validateProfileEdit({ displayName: '' })).toEqual({ ok: false, errors: { displayName: 'length' } });
    expect(validateProfileEdit({ displayName: '   ' }).ok).toBe(false);
    expect(validateProfileEdit({ displayName: 'a' }).ok).toBe(true);
    expect(validateProfileEdit({ displayName: 'a'.repeat(50) }).ok).toBe(true);
    expect(validateProfileEdit({ displayName: 'a'.repeat(51) }).ok).toBe(false);
    expect(validateProfileEdit({ displayName: `  ${'a'.repeat(50)}  ` })).toEqual({
      ok: true,
      value: { displayName: 'a'.repeat(50) },
    });
  });

  it('bounds the bio to 0 to 280', () => {
    expect(validateProfileEdit({ bio: '' }).ok).toBe(true);
    expect(validateProfileEdit({ bio: 'b'.repeat(280) }).ok).toBe(true);
    expect(validateProfileEdit({ bio: 'b'.repeat(281) })).toEqual({ ok: false, errors: { bio: 'length' } });
  });

  it('validates the theme preference', () => {
    for (const t of ['system', 'light', 'dark']) expect(validateProfileEdit({ theme: t }).ok).toBe(true);
    expect(validateProfileEdit({ theme: 'sepia' })).toEqual({ ok: false, errors: { theme: 'invalid' } });
  });

  it('validates the avatar path shape, with empty string removing the avatar', () => {
    expect(validateProfileEdit({ avatarPath: '' }).ok).toBe(true);
    expect(validateProfileEdit({ avatarPath: `${UID}/${OBJ}.webp` }).ok).toBe(true);
    for (const bad of [`${UID}/${OBJ}.gif`, `${UID}/x.png`, `${OBJ}`, `../${UID}/${OBJ}.png`]) {
      expect(validateProfileEdit({ avatarPath: bad })).toEqual({ ok: false, errors: { avatarPath: 'path' } });
    }
  });

  it('rejects the whole edit and reports every invalid field', () => {
    expect(
      validateProfileEdit({ handle: 'A', displayName: '', bio: 'b'.repeat(281), theme: 'x', avatarPath: 'p' }),
    ).toEqual({
      ok: false,
      errors: { handle: 'format', displayName: 'length', bio: 'length', theme: 'invalid', avatarPath: 'path' },
    });
  });
});

describe('validateSourceUrl (Task 23 / Property 18)', () => {
  it('validates empty, schemes, and valid URLs', () => {
    expect(validateSourceUrl('')).toBe('empty');
    expect(validateSourceUrl('ftp://example.com')).toBe('scheme');
    expect(validateSourceUrl('https://example.com')).toBe('ok');
  });
});
