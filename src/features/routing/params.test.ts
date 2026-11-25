import { describe, expect, it } from 'vitest';

import { isEventSlug, isProfileHandle, isUuid, parseAnnualRecordYear } from './params';

describe('route parameter checks', () => {
  it('accepts only four-digit Annual_Record years (Req 22.11)', () => {
    expect(parseAnnualRecordYear('2025')).toBe(2025);
    expect(parseAnnualRecordYear('0999')).toBe(999);
    for (const bad of ['abcd', '25', '20255', '2025 ', '-202', '２０２５', '']) expect(parseAnnualRecordYear(bad)).toBeNull();
  });

  it('checks uuid, Event slug and Profile handle formats', () => {
    expect(isUuid('2f1c6b1e-6d4a-4b8e-9a51-0c1d2e3f4a5b')).toBe(true);
    expect(isUuid('not-a-uuid')).toBe(false);
    expect(isEventSlug('cup-final-2026')).toBe(true);
    expect(isEventSlug('Cup_Final')).toBe(false);
    expect(isProfileHandle('nour_22')).toBe(true);
    expect(isProfileHandle('Nour_22')).toBe(true);
    expect(isProfileHandle('ab')).toBe(false);
    expect(isProfileHandle('a-b-c')).toBe(false);
  });
});
