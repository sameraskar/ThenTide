// Pure TypeScript property & unit tests for capsule contract serialization, parsing, and printing.
// Validates Req 25.1 to 25.5 and design.md "Contract canonical format".
// SQL cross-check with app.contract_canonical_text is deferred with DB tests (Req 23.50).

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CANONICAL_CONTRIBUTION_TYPES,
  CANONICAL_FILLING_WINDOWS,
  CANONICAL_OPENING_HORIZONS,
  CANONICAL_VISIBILITIES,
  type ContractVersion,
  type ContributionType,
  type FillingWindow,
  type OpeningHorizon,
  type ContractVisibility,
} from './types';
import { serializeContract } from './serializer';
import { parseContract } from './parser';
import { printContract } from './printer';

const PARAMS = { numRuns: 200, seed: 20261119 } as const;

/** Arbitrary generator for canonical, valid ContractVersion objects. */
const validContractArb: fc.Arbitrary<ContractVersion> = fc.record({
  schema: fc.constant<'tt-contract/1'>('tt-contract/1'),
  version: fc.integer({ min: 1, max: 1000 }),
  fillingPeriod: fc.constantFrom<FillingWindow>(...CANONICAL_FILLING_WINDOWS),
  sealingDeadline: fc
    .date({
      min: new Date('2020-01-01T00:00:00.000Z'),
      max: new Date('2050-12-31T23:59:59.000Z'),
    })
    .map((d) => d.toISOString()),
  openingHorizon: fc.constantFrom<OpeningHorizon>(...CANONICAL_OPENING_HORIZONS),
  visibility: fc.constantFrom<ContractVisibility>(...CANONICAL_VISIBILITIES),
  allowedTypes: fc
    .subarray([...CANONICAL_CONTRIBUTION_TYPES], { minLength: 1 })
    .map((types) =>
      CANONICAL_CONTRIBUTION_TYPES.filter((t) => types.includes(t))
    ),
  linkedEventId: fc.option(fc.uuid().map((u) => u.toLowerCase()), { nil: null }),
  earlyOpeningRule: fc.constant<'UNANIMOUS_ACCEPTED_MEMBERS'>('UNANIMOUS_ACCEPTED_MEMBERS'),
});

describe('Task 9.4 & 9.5: Contract Domain Property Tests', () => {
  describe('Golden Test Fixtures (Canonical JSON format)', () => {
    it('produces exact byte-identical canonical JSON for standard contract', () => {
      const contract: ContractVersion = {
        schema: 'tt-contract/1',
        version: 1,
        fillingPeriod: 'P7D',
        sealingDeadline: '2026-12-01T12:00:00.000Z',
        openingHorizon: 'P1Y',
        visibility: 'GROUP_PRIVATE',
        allowedTypes: ['text', 'prediction'],
        linkedEventId: null,
        earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
      };

      const expectedJson =
        '{"schema":"tt-contract/1","version":1,"fillingPeriod":"P7D","sealingDeadline":"2026-12-01T12:00:00.000Z","openingHorizon":"P1Y","visibility":"GROUP_PRIVATE","allowedTypes":["text","prediction"],"linkedEventId":null,"earlyOpeningRule":"UNANIMOUS_ACCEPTED_MEMBERS"}';

      const serialized = serializeContract(contract);
      expect(serialized).toBe(expectedJson);

      const parsed = parseContract(serialized);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.value).toEqual(contract);
      }
    });

    it('orders allowedTypes canonically and lowers UUID during serialization', () => {
      const contract: ContractVersion = {
        schema: 'tt-contract/1',
        version: 2,
        fillingPeriod: 'P30D',
        sealingDeadline: '2027-06-15T08:30:00.000Z',
        openingHorizon: 'P3Y',
        visibility: 'PUBLIC_ON_OPENING',
        allowedTypes: ['video_link', 'text', 'photo'], // Out of order
        linkedEventId: 'A0B1C2D3-E4F5-4000-8000-0123456789AB',
        earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
      };

      const serialized = serializeContract(contract);
      const parsed = parseContract(serialized);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.value.allowedTypes).toEqual(['text', 'photo', 'video_link']);
        expect(parsed.value.linkedEventId).toBe('a0b1c2d3-e4f5-4000-8000-0123456789ab');
      }
    });
  });

  describe('Property 3: Contract serialization round trip', () => {
    it('round trips valid canonical contracts faithfully through serialize and parse (200 runs)', () => {
      fc.assert(
        fc.property(validContractArb, (contract) => {
          const serialized = serializeContract(contract);

          // Must be non-empty string without whitespace around separators
          expect(serialized).not.toContain(' ');
          expect(serialized).not.toContain('\n');
          expect(serialized).not.toContain('\t');

          const parseResult = parseContract(serialized);
          expect(parseResult.ok).toBe(true);
          if (parseResult.ok) {
            expect(parseResult.value).toEqual(contract);
          }
        }),
        PARAMS
      );
    });
  });

  describe('Property 4: Contract parser rejects invalid input precisely', () => {
    it('rejects non-JSON input', () => {
      const res = parseContract('this is not json {]');
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.field).toBe('<root>');
        expect(res.error.reason).toBe('not_json');
      }
    });

    it('rejects non-object root', () => {
      for (const invalid of ['[]', 'null', '123', '"hello"', 'true']) {
        const res = parseContract(invalid);
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.error.field).toBe('<root>');
          expect(res.error.reason).toBe(invalid === 'null' || invalid === '[]' ? 'malformed' : 'malformed');
        }
      }
    });

    it('rejects unknown root keys (strict schema enforcement)', () => {
      const base: ContractVersion = {
        schema: 'tt-contract/1',
        version: 1,
        fillingPeriod: 'P7D',
        sealingDeadline: '2026-12-01T12:00:00.000Z',
        openingHorizon: 'P1Y',
        visibility: 'GROUP_PRIVATE',
        allowedTypes: ['text'],
        linkedEventId: null,
        earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
      };
      const json = JSON.stringify({ ...base, unexpectedKey: 'malicious' });
      const res = parseContract(json);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.field).toBe('<root>');
        expect(res.error.reason).toBe('malformed');
      }
    });

    it('rejects invalid or missing schema', () => {
      const c = {
        version: 1,
        fillingPeriod: 'P7D',
        sealingDeadline: '2026-12-01T12:00:00.000Z',
        openingHorizon: 'P1Y',
        visibility: 'GROUP_PRIVATE',
        allowedTypes: ['text'],
        linkedEventId: null,
        earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
      };
      expect(parseContract(JSON.stringify(c))).toEqual({
        ok: false,
        error: { field: 'schema', reason: 'missing' },
      });
      expect(parseContract(JSON.stringify({ ...c, schema: 'tt-contract/2' }))).toEqual({
        ok: false,
        error: { field: 'schema', reason: 'not_allowed' },
      });
    });

    it('rejects invalid or non-integer version < 1', () => {
      const base = {
        schema: 'tt-contract/1',
        fillingPeriod: 'P7D',
        sealingDeadline: '2026-12-01T12:00:00.000Z',
        openingHorizon: 'P1Y',
        visibility: 'GROUP_PRIVATE',
        allowedTypes: ['text'],
        linkedEventId: null,
        earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
      };
      expect(parseContract(JSON.stringify(base))).toEqual({
        ok: false,
        error: { field: 'version', reason: 'missing' },
      });
      expect(parseContract(JSON.stringify({ ...base, version: 0 }))).toEqual({
        ok: false,
        error: { field: 'version', reason: 'malformed' },
      });
      expect(parseContract(JSON.stringify({ ...base, version: -5 }))).toEqual({
        ok: false,
        error: { field: 'version', reason: 'malformed' },
      });
      expect(parseContract(JSON.stringify({ ...base, version: 1.5 }))).toEqual({
        ok: false,
        error: { field: 'version', reason: 'malformed' },
      });
    });

    it('rejects invalid timestamps', () => {
      const base = {
        schema: 'tt-contract/1',
        version: 1,
        fillingPeriod: 'P7D',
        openingHorizon: 'P1Y',
        visibility: 'GROUP_PRIVATE',
        allowedTypes: ['text'],
        linkedEventId: null,
        earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
      };
      const badTimestamps = [
        '2026-12-01',
        '2026-12-01T12:00:00Z', // missing ms precision
        '2026-12-01T12:00:00.00Z',
        'not-a-date',
        '2026-02-30T12:00:00.000Z', // invalid calendar date
      ];
      for (const ts of badTimestamps) {
        const res = parseContract(JSON.stringify({ ...base, sealingDeadline: ts }));
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.error.field).toBe('sealingDeadline');
          expect(res.error.reason).toBe('invalid_timestamp');
        }
      }
    });

    it('rejects duplicate or uncanonical allowedTypes', () => {
      const base = {
        schema: 'tt-contract/1',
        version: 1,
        fillingPeriod: 'P7D',
        sealingDeadline: '2026-12-01T12:00:00.000Z',
        openingHorizon: 'P1Y',
        visibility: 'GROUP_PRIVATE',
        linkedEventId: null,
        earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
      };

      // Empty array
      expect(parseContract(JSON.stringify({ ...base, allowedTypes: [] }))).toEqual({
        ok: false,
        error: { field: 'allowedTypes', reason: 'malformed' },
      });

      // Duplicates
      expect(parseContract(JSON.stringify({ ...base, allowedTypes: ['text', 'text'] }))).toEqual({
        ok: false,
        error: { field: 'allowedTypes', reason: 'malformed' },
      });

      // Uncanonical order (photo before text)
      expect(parseContract(JSON.stringify({ ...base, allowedTypes: ['photo', 'text'] }))).toEqual({
        ok: false,
        error: { field: 'allowedTypes', reason: 'malformed' },
      });

      // Unknown type
      expect(parseContract(JSON.stringify({ ...base, allowedTypes: ['unknown_type'] }))).toEqual({
        ok: false,
        error: { field: 'allowedTypes', reason: 'not_allowed' },
      });
    });

    it('rejects malformed linkedEventId', () => {
      const base = {
        schema: 'tt-contract/1',
        version: 1,
        fillingPeriod: 'P7D',
        sealingDeadline: '2026-12-01T12:00:00.000Z',
        openingHorizon: 'P1Y',
        visibility: 'GROUP_PRIVATE',
        allowedTypes: ['text'],
        earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
      };

      // Uppercase UUID (must be lowercase)
      expect(
        parseContract(
          JSON.stringify({ ...base, linkedEventId: 'A0B1C2D3-E4F5-4000-8000-0123456789AB' })
        )
      ).toEqual({
        ok: false,
        error: { field: 'linkedEventId', reason: 'malformed' },
      });

      // Invalid string
      expect(parseContract(JSON.stringify({ ...base, linkedEventId: 'not-a-uuid' }))).toEqual({
        ok: false,
        error: { field: 'linkedEventId', reason: 'malformed' },
      });
    });

    it('rejects invalid earlyOpeningRule', () => {
      const base = {
        schema: 'tt-contract/1',
        version: 1,
        fillingPeriod: 'P7D',
        sealingDeadline: '2026-12-01T12:00:00.000Z',
        openingHorizon: 'P1Y',
        visibility: 'GROUP_PRIVATE',
        allowedTypes: ['text'],
        linkedEventId: null,
      };

      expect(
        parseContract(JSON.stringify({ ...base, earlyOpeningRule: 'MAJORITY' }))
      ).toEqual({
        ok: false,
        error: { field: 'earlyOpeningRule', reason: 'not_allowed' },
      });
    });
  });

  describe('Property 5: Contract printer completeness', () => {
    it('includes all mandatory legal and structural terms in printed text across random contracts', () => {
      fc.assert(
        fc.property(validContractArb, (contract) => {
          const text = printContract(contract);
          expect(text.sections.length).toBeGreaterThanOrEqual(4);

          const allLines = text.sections.flatMap((s) => s.lines).join(' ');

          // Contract version & schema
          expect(allLines).toContain(contract.schema);
          expect(allLines).toContain(String(contract.version));

          // Mandatory legal principles (Req 25.4, 5.6, 5.7, 28.10)
          // 1. Equal voting rights
          expect(allLines).toMatch(/equal\s+(?:voting\s+)?rights/i);

          // 2. Unanimous early opening
          expect(allLines).toMatch(/unanimous\s+approval/i);

          // 3. Immutability upon sealing
          expect(allLines).toMatch(/immutable/i);

          // 4. Minimum 2 members
          expect(allLines).toMatch(/2\s+accepted\s+members/i);

          // 5. Sealed secrecy
          expect(allLines).toMatch(/sealed\s+and\s+unreadable/i);

          // 6. AI processing rule & private capsule isolation
          expect(allLines).toMatch(/AI\s+processing/i);
          expect(allLines).toMatch(/never\s+sent\s+to\s+AI/i);
        }),
        PARAMS
      );
    });

    it('prints specific opening date when opensAt is provided in PrintContext', () => {
      const contract: ContractVersion = {
        schema: 'tt-contract/1',
        version: 1,
        fillingPeriod: 'P7D',
        sealingDeadline: '2026-12-01T12:00:00.000Z',
        openingHorizon: 'P1Y',
        visibility: 'GROUP_PRIVATE',
        allowedTypes: ['text'],
        linkedEventId: null,
        earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
      };

      const opensAt = new Date('2027-12-01T12:00:00.000Z');
      const text = printContract(contract, { opensAt, timeZone: 'UTC' });
      const openingSection = text.sections.find((s) => s.title.includes('Opening Date'));
      expect(openingSection).toBeDefined();
      const line = openingSection?.lines.find((l) => l.includes('Calculated opening timestamp'));
      expect(line).toBeDefined();
      expect(line).toContain('2027');
    });
  });
});
