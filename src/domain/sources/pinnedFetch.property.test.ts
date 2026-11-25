// src/domain/sources/pinnedFetch.property.test.ts
// Property test for pinned fetch orchestration (Task 23.6)
// Validates: Property 19 (Requirements 11.11, 11.13, 11.15, 11.16, 11.18, 11.19, 11.21, 11.22, 23.25)

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  runPinnedFetchOrchestration,
  type MockSocketEnvironment,
  MAX_BODY_BYTES,
  MAX_REDIRECTS,
  DEADLINE_MS,
} from './pinnedFetch';

describe('Property 19: Pinned fetch orchestration', () => {
  it('connects only to a validated IP, and refuses connection if any resolved address is prohibited', async () => {
    // 1. Prohibited address in DNS response
    const envWithProhibited: MockSocketEnvironment = {
      dns: {
        'bad-site.com': ['93.184.216.34', '127.0.0.1'], // contains loopback
      },
      responses: {
        default: { status: 200, headers: { 'content-type': 'text/html' }, body: '<html>ok</html>' },
      },
    };

    const resProhibited = await runPinnedFetchOrchestration('https://bad-site.com/news', envWithProhibited);
    expect(resProhibited.ok).toBe(false);
    expect(resProhibited.status).toBe('metadata_unavailable');
    expect(resProhibited.manualEntry).toBe(true);
    expect(resProhibited.connectedIp).toBeUndefined();

    // 2. All addresses allowed
    const envAllowed: MockSocketEnvironment = {
      dns: {
        'good-site.com': ['93.184.216.34', '151.101.1.69'],
      },
      responses: {
        default: { status: 200, headers: { 'content-type': 'text/html' }, body: '<html>ok</html>' },
      },
    };

    const resAllowed = await runPinnedFetchOrchestration('https://good-site.com/news', envAllowed);
    expect(resAllowed.ok).toBe(true);
    expect(resAllowed.status).toBe('ok');
    expect(resAllowed.connectedIp).toBe('93.184.216.34');
  });

  it('follows at most 3 redirects each re-validated, and aborts on a 4th redirect', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 6 }), async (chainLen) => {
        const dns: Record<string, string[]> = {};
        const responses: Record<string, any> = {};

        for (let i = 0; i <= chainLen; i++) {
          const host = `hop-${i}.com`;
          dns[host] = ['93.184.216.34'];
          if (i < chainLen) {
            responses[`https://${host}/page`] = {
              status: 302,
              headers: { location: `https://hop-${i + 1}.com/page`, 'content-type': 'text/html' },
              body: '',
            };
          } else {
            responses[`https://${host}/page`] = {
              status: 200,
              headers: { 'content-type': 'text/html' },
              body: '<html>destination</html>',
            };
          }
        }

        const env: MockSocketEnvironment = { dns, responses };
        const result = await runPinnedFetchOrchestration('https://hop-0.com/page', env);

        if (chainLen <= MAX_REDIRECTS) {
          expect(result.ok).toBe(true);
          expect(result.status).toBe('ok');
          expect(result.redirectsFollowed).toBe(chainLen);
        } else {
          expect(result.ok).toBe(false);
          expect(result.status).toBe('metadata_unavailable');
          expect(result.manualEntry).toBe(true);
          expect(result.errorCategory).toBe('redirect_limit');
        }
      }),
      { numRuns: 20 }
    );
  });

  it('aborts immediately when a redirect target resolves to a prohibited IP', async () => {
    const env: MockSocketEnvironment = {
      dns: {
        'initial.com': ['93.184.216.34'],
        'internal-target.com': ['10.0.0.1'], // private address
      },
      responses: {
        'https://initial.com/start': {
          status: 301,
          headers: { location: 'https://internal-target.com/secret' },
          body: '',
        },
      },
    };

    const res = await runPinnedFetchOrchestration('https://initial.com/start', env);
    expect(res.ok).toBe(false);
    expect(res.status).toBe('metadata_unavailable');
    expect(res.manualEntry).toBe(true);
    expect(res.errorCategory).toBe('prohibited_ip');
  });

  it('aborts and sets metadata_unavailable when body exceeds 2 MB (2,097,152 bytes)', async () => {
    const overSizedBody = 'X'.repeat(MAX_BODY_BYTES + 10);
    const env: MockSocketEnvironment = {
      dns: { 'huge.com': ['93.184.216.34'] },
      responses: {
        default: { status: 200, headers: { 'content-type': 'text/html' }, body: overSizedBody },
      },
    };

    const res = await runPinnedFetchOrchestration('https://huge.com/doc', env);
    expect(res.ok).toBe(false);
    expect(res.status).toBe('metadata_unavailable');
    expect(res.manualEntry).toBe(true);
    expect(res.errorCategory).toBe('size_limit');
  });

  it('aborts when content-type is not text/html or application/xhtml+xml', async () => {
    const nonHtmlTypes = [
      'application/json',
      'application/pdf',
      'image/png',
      'text/plain',
      'video/mp4',
    ];

    for (const ct of nonHtmlTypes) {
      const env: MockSocketEnvironment = {
        dns: { 'site.com': ['93.184.216.34'] },
        responses: {
          default: { status: 200, headers: { 'content-type': ct }, body: 'data' },
        },
      };

      const res = await runPinnedFetchOrchestration('https://site.com/file', env);
      expect(res.ok).toBe(false);
      expect(res.status).toBe('metadata_unavailable');
      expect(res.manualEntry).toBe(true);
      expect(res.errorCategory).toBe('content_type');
    }
  });

  it('aborts when cumulative duration exceeds 10 seconds deadline', async () => {
    const env: MockSocketEnvironment = {
      dns: { 'slow.com': ['93.184.216.34'] },
      responses: {
        default: { status: 200, headers: { 'content-type': 'text/html' }, body: '<html>slow</html>' },
      },
      simulatedTimeMs: DEADLINE_MS + 100, // exceed 10s
    };

    const res = await runPinnedFetchOrchestration('https://slow.com/slow', env);
    expect(res.ok).toBe(false);
    expect(res.status).toBe('metadata_unavailable');
    expect(res.manualEntry).toBe(true);
    expect(res.errorCategory).toBe('timeout');
  });
});
