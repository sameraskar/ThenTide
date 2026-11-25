// src/domain/moderation/contentCheck.property.test.ts
// Property 36: Content checks
// Validates: Requirements 19.11, 19.16

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  hasDisallowedUrlScheme,
  exceedsLengthLimit,
  matchesBlocklist,
  evaluateContentCheck,
  evaluatePublicReleaseCheck,
} from './contentCheck';

describe('Property 36: Content checks', () => {
  it('detects and rejects disallowed URL schemes (any scheme other than http or https)', () => {
    const disallowedSchemeArb = fc.constantFrom(
      'javascript:alert(1)',
      'data:text/html;base64,PHNjcmlwdD4=',
      'file:///etc/passwd',
      'blob:https://example.com/uuid',
      'vbscript:msgbox(1)',
      'ftp://ftp.example.com/file',
      'about:blank'
    );

    fc.assert(
      fc.property(disallowedSchemeArb, (disallowedUrl) => {
        expect(hasDisallowedUrlScheme(null, disallowedUrl)).toBe(true);

        const result = evaluateContentCheck({ url: disallowedUrl });
        expect(result.passed).toBe(false);
        expect(result.failedCheck).toBe('disallowed_url_scheme');
      }),
      { numRuns: 100 }
    );
  });

  it('allows valid http and https URLs when other checks pass', () => {
    const validUrlArb = fc.webUrl();

    fc.assert(
      fc.property(validUrlArb, (validUrl) => {
        expect(hasDisallowedUrlScheme(null, validUrl)).toBe(false);

        const result = evaluateContentCheck({
          url: validUrl,
          text: 'Clean benign discussion text',
          maxLength: 1000,
          blocklist: ['blockedword'],
        });
        expect(result.passed).toBe(true);
        expect(result.failedCheck).toBeNull();
      }),
      { numRuns: 100 }
    );
  });

  it('detects text exceeding length limits', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 10, max: 200 }),
        fc.integer({ min: 1, max: 50 }),
        (limit, excess) => {
          const longText = 'a'.repeat(limit + excess);
          expect(exceedsLengthLimit(longText, limit)).toBe(true);

          const result = evaluateContentCheck({
            text: longText,
            maxLength: limit,
          });
          expect(result.passed).toBe(false);
          expect(result.failedCheck).toBe('length_limit_exceeded');
        }
      ),
      { numRuns: 100 }
    );
  });

  it('detects case-insensitive matches against blocklist terms', () => {
    const termArb = fc.stringMatching(/^[a-z]{3,10}$/);

    fc.assert(
      fc.property(termArb, (term) => {
        const blocklist = [term];
        const matchingText = `This text contains ${term.toUpperCase()} inside it.`;

        expect(matchesBlocklist(matchingText, null, blocklist)).toBe(term.toLowerCase());

        const result = evaluateContentCheck({
          text: matchingText,
          blocklist,
        });
        expect(result.passed).toBe(false);
        expect(result.failedCheck).toBe('blocklist_match');
        expect(result.matchedBlocklistTerm).toBe(term.toLowerCase());
      }),
      { numRuns: 100 }
    );
  });

  it('evaluates public release check and withholds failing contribution with a system report', () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.uuid(),
        fc.uuid(),
        fc.constantFrom('javascript:evil()', 'data:text/plain;test', 'ftp://bad.com'),
        (contributionId, authorId, capsuleId, badUrl) => {
          const outcome = evaluatePublicReleaseCheck({
            contribution: {
              id: contributionId,
              authorId,
              capsuleId,
              bodyText: 'Valid message body',
              videoUrl: badUrl,
            },
          });

          expect(outcome.passed).toBe(false);
          expect(outcome.withheldFromPublicOutput).toBe(true);
          expect(outcome.systemReportCreated).toBe(true);
          expect(outcome.authorNotified).toBe(true);
          expect(outcome.failedCheck).toBe('disallowed_url_scheme');
          expect(outcome.notificationType).toBe('content_check_notice');
        }
      ),
      { numRuns: 100 }
    );
  });

  it('allows public release for clean consented contributions', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.uuid(), fc.uuid(), (contributionId, authorId, capsuleId) => {
        const outcome = evaluatePublicReleaseCheck({
          contribution: {
            id: contributionId,
            authorId,
            capsuleId,
            bodyText: 'Safe capsule reflection and memories.',
            sourceUrl: 'https://example.com/article',
          },
          blocklist: ['prohibited_term'],
        });

        expect(outcome.passed).toBe(true);
        expect(outcome.withheldFromPublicOutput).toBe(false);
        expect(outcome.systemReportCreated).toBe(false);
        expect(outcome.authorNotified).toBe(false);
        expect(outcome.failedCheck).toBeNull();
      }),
      { numRuns: 100 }
    );
  });
});
