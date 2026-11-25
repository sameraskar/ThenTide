// src/domain/ai/citations.property.test.ts
// Property 14: Citations are a subset of the Retrieved_Source_Set
// Validates: Requirements 12.9, 12.10, 12.11, 12.12, 12.14, 13.9, 23.27

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { validateCaptureCitations, validatePresentationCitations } from './citations';
import type { CaptureOutput, PresentationOutput, RetrievedSource } from './types';

const retrievedSourceArb = fc.record<RetrievedSource>({
  sourceId: fc.uuid(),
  url: fc.webUrl(),
  title: fc.string({ minLength: 1, maxLength: 50 }),
  publisher: fc.option(fc.string({ minLength: 1, maxLength: 30 }), { nil: undefined }),
  publishedAt: fc.option(fc.constant('2026-01-01T00:00:00Z'), { nil: undefined }),
  retrievedAt: fc.constant('2026-11-21T12:00:00Z'),
  excerpt: fc.option(fc.string({ maxLength: 100 }), { nil: undefined }),
});

describe('Property 14: Citations are a subset of Retrieved_Source_Set', () => {
  it('Validated capture citations are always a subset of retrieved source IDs', () => {
    fc.assert(
      fc.property(
        fc.array(retrievedSourceArb, { minLength: 1, maxLength: 5 }),
        fc.array(fc.uuid(), { minLength: 0, maxLength: 8 }),
        (retrievedSources, rawCitationIds) => {
          const rawOutput: CaptureOutput = {
            classification: 'factual_claim',
            summary: [{ text: 'Claim summary', citationIds: rawCitationIds }],
            claims: [{ text: 'Detailed claim', stances: rawCitationIds.map((id) => ({ sourceId: id, stance: 'supports' })) }],
            missingEvidence: false,
          };

          const { validatedOutput, citations } = validateCaptureCitations(rawOutput, retrievedSources);

          const validSourceIds = new Set(retrievedSources.map((s) => s.sourceId));

          // Every cited sourceId must be in the retrieved source set
          for (const c of citations) {
            expect(validSourceIds.has(c.sourceId)).toBe(true);
          }

          // In summary, all remaining citationIds must be in validSourceIds
          for (const s of validatedOutput.summary) {
            for (const cid of s.citationIds) {
              expect(validSourceIds.has(cid)).toBe(true);
            }
            if (s.citationIds.length === 0) {
              expect(s.unsourced).toBe(true);
            }
          }

          // In claims, all stances must reference validSourceIds
          for (const cl of validatedOutput.claims) {
            for (const st of cl.stances) {
              expect(validSourceIds.has(st.sourceId)).toBe(true);
            }
          }
        }
      ),
      { numRuns: 50 }
    );
  });

  it('Validated presentation citations are always a subset of retrieved source IDs', () => {
    fc.assert(
      fc.property(
        fc.array(retrievedSourceArb, { minLength: 1, maxLength: 5 }),
        fc.array(fc.uuid(), { minLength: 0, maxLength: 6 }),
        (retrievedSources, rawCitationIds) => {
          const rawOutput: PresentationOutput = {
            knownThen: {
              paragraphs: [{ text: 'Para 1', citationIds: rawCitationIds }],
              missingEvidence: false,
            },
            happenedLater: {
              paragraphs: [{ text: 'Para 2', citationIds: rawCitationIds }],
              missingEvidence: false,
            },
            biggerPicture: {
              paragraphs: [{ text: 'Para 3', citationIds: [] }],
              missingEvidence: true,
            },
            perspectives: [
              {
                sourceRef: { type: 'source', id: 'ref-1' },
                text: 'Perspective 1',
                citationIds: rawCitationIds,
              },
            ],
            outcome: 'unresolved',
          };

          const { validatedOutput, citations } = validatePresentationCitations(rawOutput, retrievedSources);
          const validSourceIds = new Set(retrievedSources.map((s) => s.sourceId));

          for (const c of citations) {
            expect(validSourceIds.has(c.sourceId)).toBe(true);
          }

          for (const p of validatedOutput.knownThen.paragraphs) {
            for (const cid of p.citationIds) {
              expect(validSourceIds.has(cid)).toBe(true);
            }
            if (p.citationIds.length === 0) {
              expect(p.unsourced).toBe(true);
            }
          }
        }
      ),
      { numRuns: 50 }
    );
  });

  it('Citation metadata fields are strictly copied from the retrieved set', () => {
    const knownSource: RetrievedSource = {
      sourceId: 'src-123',
      url: 'https://example.com/canonical',
      title: 'Canonical Document',
      publisher: 'Authority Org',
      publishedAt: '2025-05-01T00:00:00Z',
      retrievedAt: '2026-11-21T10:00:00Z',
    };

    const rawOutput: CaptureOutput = {
      classification: 'factual_claim',
      summary: [{ text: 'Sentence with citation', citationIds: ['src-123', 'fake-source'] }],
      claims: [],
      missingEvidence: false,
    };

    const { citations } = validateCaptureCitations(rawOutput, [knownSource]);

    expect(citations).toHaveLength(1);
    expect(citations[0]).toEqual({
      sourceId: 'src-123',
      title: 'Canonical Document',
      url: 'https://example.com/canonical',
      publisher: 'Authority Org',
      publishedAt: '2025-05-01T00:00:00Z',
      retrievedAt: '2026-11-21T10:00:00Z',
    });
  });
});
