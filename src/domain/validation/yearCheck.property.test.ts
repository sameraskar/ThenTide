// Pure reference-predicate property test for Property 32 (Year check input validation).
//
// Property 32: Input validators agree with their reference predicates (year check)
// Validates: Requirements 22.1, 22.11
//
// Tests parseAnnualRecordYear against an independent reference oracle.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { parseAnnualRecordYear } from './reference';

const PARAMS = { numRuns: 500, seed: 20261121 } as const;

/**
 * Independent reference oracle for a 4-digit ASCII year string.
 * Uses character-by-character validation and explicit ASCII code range checks,
 * completely independent of regular expressions.
 */
function referenceYearOracle(input: string): number | null {
  if (typeof input !== 'string') return null;
  if (input.length !== 4) return null;
  for (let i = 0; i < 4; i++) {
    const code = input.charCodeAt(i);
    // ASCII digits '0' (48) to '9' (57)
    if (code < 48 || code > 57) {
      return null;
    }
  }
  const parsed = Number(input);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

describe('Property 32: Year check input validation agrees with reference predicate', () => {
  it('agrees with reference oracle on exact 4-digit ASCII strings (valid domain)', () => {
    // Generates 4-character strings where each character is '0'-'9'
    const validYearArb = fc
      .array(
        fc.integer({ min: 48, max: 57 }).map((c) => String.fromCharCode(c)),
        { minLength: 4, maxLength: 4 },
      )
      .map((arr) => arr.join(''));

    fc.assert(
      fc.property(validYearArb, (yearStr) => {
        const actual = parseAnnualRecordYear(yearStr);
        const expected = referenceYearOracle(yearStr);
        expect(actual).toBe(expected);
        expect(actual).not.toBeNull();
        expect(typeof actual).toBe('number');
      }),
      PARAMS,
    );
  });

  it('agrees with reference oracle on strings of wrong lengths (too short or too long)', () => {
    // Generates digit strings with length != 4
    const wrongLengthArb = fc
      .integer({ min: 0, max: 20 })
      .filter((len) => len !== 4)
      .chain((len) =>
        fc
          .array(
            fc.integer({ min: 48, max: 57 }).map((c) => String.fromCharCode(c)),
            { minLength: len, maxLength: len },
          )
          .map((arr) => arr.join('')),
      );

    fc.assert(
      fc.property(wrongLengthArb, (str) => {
        const actual = parseAnnualRecordYear(str);
        const expected = referenceYearOracle(str);
        expect(actual).toBe(expected);
        expect(actual).toBeNull();
      }),
      PARAMS,
    );
  });

  it('agrees with reference oracle on 4-char strings containing non-digit characters', () => {
    // Generate 4-character strings where at least one character is NOT ASCII 48-57
    const nonDigitYearArb = fc
      .array(fc.string({ minLength: 1, maxLength: 1 }), { minLength: 4, maxLength: 4 })
      .map((arr) => arr.join(''))
      .filter((str) => str.split('').some((c) => c.charCodeAt(0) < 48 || c.charCodeAt(0) > 57));

    fc.assert(
      fc.property(nonDigitYearArb, (str) => {
        const actual = parseAnnualRecordYear(str);
        const expected = referenceYearOracle(str);
        expect(actual).toBe(expected);
        expect(actual).toBeNull();
      }),
      PARAMS,
    );
  });

  it('agrees with reference oracle across arbitrary strings', () => {
    fc.assert(
      fc.property(fc.string(), (str) => {
        const actual = parseAnnualRecordYear(str);
        const expected = referenceYearOracle(str);
        expect(actual).toBe(expected);
      }),
      PARAMS,
    );
  });

  it('agrees with reference oracle on whitespace-padded strings (should reject without trimming)', () => {
    const paddedArb = fc
      .tuple(
        fc.constantFrom(' ', '\t', '\n', '  '),
        fc.integer({ min: 1000, max: 9999 }).map(String),
      )
      .chain(([pad, digits]) => fc.constantFrom(`${pad}${digits}`, `${digits}${pad}`, `${pad}${digits}${pad}`));

    fc.assert(
      fc.property(paddedArb, (paddedStr) => {
        const actual = parseAnnualRecordYear(paddedStr);
        const expected = referenceYearOracle(paddedStr);
        expect(actual).toBe(expected);
        expect(actual).toBeNull();
      }),
      PARAMS,
    );
  });
});
