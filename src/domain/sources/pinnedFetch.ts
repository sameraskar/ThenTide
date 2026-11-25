// src/domain/sources/pinnedFetch.ts
// Pure TypeScript reference model for Pinned Fetch Orchestration (Task 23.3, 23.6)
// Validates: Property 19 (Pinned fetch orchestration)
// Requirements: 11.11, 11.13, 11.15, 11.16, 11.18, 11.19, 11.21, 11.22, 23.25

import { classifyIp, evaluateSourceUrlPolicy } from './ssrfClassifier';

export interface MockDnsResult {
  [host: string]: string[];
}

export interface MockHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface MockSocketEnvironment {
  dns: MockDnsResult;
  responses: Record<string, MockHttpResponse>;
  simulatedTimeMs?: number;
}

export interface PinnedFetchOutcome {
  ok: boolean;
  status?: 'ok' | 'metadata_unavailable';
  manualEntry: boolean;
  connectedIp?: string;
  redirectsFollowed: number;
  body?: string;
  errorCategory?: string;
}

export const MAX_BODY_BYTES = 2_097_152;
export const MAX_REDIRECTS = 3;
export const DEADLINE_MS = 10_000;

/**
 * Pure reference model of pinned fetch orchestration used to verify Property 19.
 */
export async function runPinnedFetchOrchestration(
  initialUrl: string,
  env: MockSocketEnvironment
): Promise<PinnedFetchOutcome> {
  let currentUrl = initialUrl;
  let redirects = 0;
  let elapsedMs = 0;
  let connectedIp: string | undefined;

  while (true) {
    if (elapsedMs >= DEADLINE_MS) {
      return { ok: false, status: 'metadata_unavailable', manualEntry: true, errorCategory: 'timeout', redirectsFollowed: redirects };
    }

    // 1. Validate URL policy
    const urlPolicy = evaluateSourceUrlPolicy(currentUrl);
    if (!urlPolicy.valid) {
      return { ok: false, status: 'metadata_unavailable', manualEntry: true, errorCategory: 'validation', redirectsFollowed: redirects };
    }

    const parsed = new URL(currentUrl);
    const host = parsed.hostname.startsWith('[') ? parsed.hostname.slice(1, -1) : parsed.hostname;

    // 2. DNS resolution and address verification (Req 11.11, 11.12)
    const addrs = env.dns[host] || [];
    if (addrs.length === 0) {
      return { ok: false, status: 'metadata_unavailable', manualEntry: true, errorCategory: 'dns', redirectsFollowed: redirects };
    }

    // Every address must be allowed (Req 11.12)
    for (const a of addrs) {
      if (classifyIp(a) === 'prohibited') {
        return { ok: false, status: 'metadata_unavailable', manualEntry: true, errorCategory: 'prohibited_ip', redirectsFollowed: redirects };
      }
    }

    // Connect ONLY to validated IP (Req 11.13)
    const v4 = addrs.find((a) => !a.includes(':'));
    connectedIp = v4 || addrs[0];

    // Simulate request duration
    elapsedMs += env.simulatedTimeMs || 50;
    if (elapsedMs > DEADLINE_MS) {
      return { ok: false, status: 'metadata_unavailable', manualEntry: true, errorCategory: 'timeout', redirectsFollowed: redirects };
    }

    // 3. Mock socket lookup
    const resp = env.responses[currentUrl] || env.responses[parsed.pathname] || env.responses['default'];
    if (!resp) {
      return { ok: false, status: 'metadata_unavailable', manualEntry: true, errorCategory: 'network', redirectsFollowed: redirects };
    }

    // 4. Check redirects
    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      redirects++;
      if (redirects > MAX_REDIRECTS) {
        return { ok: false, status: 'metadata_unavailable', manualEntry: true, errorCategory: 'redirect_limit', redirectsFollowed: redirects };
      }
      const loc = resp.headers['location'];
      if (!loc) {
        return { ok: false, status: 'metadata_unavailable', manualEntry: true, errorCategory: 'redirect_no_location', redirectsFollowed: redirects };
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    // 5. Content type check (Req 11.19)
    const ct = (resp.headers['content-type'] || '').toLowerCase();
    if (!ct.includes('text/html') && !ct.includes('application/xhtml+xml')) {
      return { ok: false, status: 'metadata_unavailable', manualEntry: true, errorCategory: 'content_type', redirectsFollowed: redirects };
    }

    // 6. Body size check (Req 11.18)
    const bodyBytes = new TextEncoder().encode(resp.body).length;
    if (bodyBytes > MAX_BODY_BYTES) {
      return { ok: false, status: 'metadata_unavailable', manualEntry: true, errorCategory: 'size_limit', redirectsFollowed: redirects };
    }

    return {
      ok: true,
      status: 'ok',
      manualEntry: false,
      connectedIp,
      redirectsFollowed: redirects,
      body: resp.body,
    };
  }
}
