// supabase/functions/_shared/ssrf/http1.ts
// Minimal pinned HTTP/1.1 client for SSRF-safe metadata fetching (Task 23.3)
// Requirements: 11.11, 11.13, 11.15, 11.16, 11.17, 11.18, 11.19, 11.21, 11.22. Design lines 821-828.

import { validateUrl, FetchFail, type ParsedUrl } from './url.ts';
import { resolveAndValidateDns, type DnsHooks } from './dns.ts';

export const MAX_BODY_BYTES = 2_097_152; // 2 MB (Req 11.18)
export const MAX_REDIRECTS = 3;          // At most 3 redirects (Req 11.15, 11.16)
export const TOTAL_DEADLINE_MS = 10_000; // 10 s across all redirects (Req 11.17)

export interface HttpHooks extends DnsHooks {
  dial: (ip: string, port: number, signal?: AbortSignal) => Promise<any>;
  startTls: (conn: any, hostname: string) => Promise<any>;
}

export const prodHttpHooks: HttpHooks = {
  resolve: async (host, signal) => {
    const DenoObj = (globalThis as any).Deno;
    if (typeof DenoObj?.resolveDns !== 'function') throw new Error('resolveDns unavailable');
    const out: string[] = [];
    for (const t of ['A', 'AAAA'] as const) {
      try {
        const records = await DenoObj.resolveDns(host, t, { signal });
        if (Array.isArray(records)) out.push(...records);
      } catch (e) {
        if (signal?.aborted) throw e;
      }
    }
    return out;
  },
  dial: (ip, port) => (globalThis as any).Deno.connect({ hostname: ip, port, transport: 'tcp' }),
  startTls: (conn, hostname) => (globalThis as any).Deno.startTls(conn, { hostname }),
};

export interface FetchResult {
  status: number;
  headers: Record<string, string>;
  body: string;
  finalUrl: string;
}

/**
 * Pinned HTTP/1.1 GET fetcher.
 * Connects exclusively to validated IP literals and enforces 10s deadline, 2MB size cap,
 * at most 3 redirects, and HTML content types only.
 */
export async function pinnedFetch(
  initialUrl: string,
  hooks: HttpHooks = prodHttpHooks,
  deadlineMs: number = TOTAL_DEADLINE_MS
): Promise<FetchResult> {
  const abortController = new AbortController();
  const deadlineTimeout = setTimeout(() => {
    abortController.abort(new FetchFail('timeout', '10s deadline exceeded'));
  }, deadlineMs);

  let currentUrl = initialUrl;
  let redirectCount = 0;

  try {
    while (true) {
      if (abortController.signal.aborted) {
        throw new FetchFail('timeout', 'deadline exceeded');
      }

      // 1. Validate URL (Req 11.5, 11.10)
      const parsed: ParsedUrl = validateUrl(currentUrl);

      // 2. Resolve DNS and validate IP (Req 11.11, 11.12, 11.13)
      const dnsResult = await resolveAndValidateDns(parsed.host, abortController.signal, hooks);
      if (!dnsResult.ok || !dnsResult.pinnedIp) {
        throw new FetchFail('prohibited', dnsResult.error || 'dns resolution rejected');
      }

      // 3. Dial pinned IP (Req 11.13)
      let conn: any;
      try {
        conn = await hooks.dial(dnsResult.pinnedIp, parsed.port, abortController.signal);
      } catch (err: any) {
        throw new FetchFail('network', `dial failed: ${err?.message || 'connection error'}`);
      }

      // 4. Upgrade TLS if HTTPS
      if (parsed.https) {
        try {
          conn = await hooks.startTls(conn, parsed.host);
        } catch (err: any) {
          try { conn.close(); } catch {}
          throw new FetchFail('network', `tls handshake failed: ${err?.message || 'handshake error'}`);
        }
      }

      // 5. Send HTTP/1.1 GET request (Req 11.21: no cookies, no auth)
      const pathAndQuery = (parsed.url.pathname || '/') + (parsed.url.search || '');
      const reqHeaders = [
        `GET ${pathAndQuery} HTTP/1.1`,
        `Host: ${parsed.host}`,
        `User-Agent: ThenTideMetadata/1.0 (+https://thentide.com)`,
        `Accept: text/html,application/xhtml+xml`,
        `Accept-Encoding: identity`,
        `Connection: close`,
        '',
        '',
      ].join('\r\n');

      const encoder = new TextEncoder();
      const decoder = new TextDecoder();

      try {
        await conn.write(encoder.encode(reqHeaders));
      } catch (err: any) {
        try { conn.close(); } catch {}
        throw new FetchFail('network', `write failed: ${err?.message}`);
      }

      // 6. Read response headers and body (capped at 2 MB, Req 11.18)
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      const readBuf = new Uint8Array(16 * 1024);

      try {
        while (true) {
          if (abortController.signal.aborted) {
            throw new FetchFail('timeout', 'deadline exceeded during read');
          }
          const n = await conn.read(readBuf);
          if (n === null || n === 0) break;
          totalBytes += n;
          if (totalBytes > MAX_BODY_BYTES + 32 * 1024) { // allow margin for header
            throw new FetchFail('size', 'body exceeded 2 MB cap');
          }
          chunks.push(readBuf.slice(0, n));
        }
      } catch (err: any) {
        try { conn.close(); } catch {}
        if (err instanceof FetchFail) throw err;
        throw new FetchFail('network', `read failed: ${err?.message}`);
      } finally {
        try { conn.close(); } catch {}
      }

      // Concat response bytes
      const responseBytes = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        responseBytes.set(chunk, offset);
        offset += chunk.length;
      }

      const responseText = decoder.decode(responseBytes);
      const headerEndIdx = responseText.indexOf('\r\n\r\n');
      if (headerEndIdx === -1) {
        throw new FetchFail('content-type', 'malformed http response headers');
      }

      const headerPart = responseText.slice(0, headerEndIdx);
      const bodyPart = responseText.slice(headerEndIdx + 4);

      if (encoder.encode(bodyPart).length > MAX_BODY_BYTES) {
        throw new FetchFail('size', 'body exceeded 2 MB cap');
      }

      const headerLines = headerPart.split('\r\n');
      const statusLine = headerLines[0] || '';
      const statusMatch = statusLine.match(/^HTTP\/1\.[01]\s+(\d{3})/i);
      const statusCode = statusMatch && statusMatch[1] ? Number(statusMatch[1]) : 0;

      const headers: Record<string, string> = {};
      for (let i = 1; i < headerLines.length; i++) {
        const line = headerLines[i]!;
        const colon = line.indexOf(':');
        if (colon > 0) {
          const key = line.slice(0, colon).trim().toLowerCase();
          const val = line.slice(colon + 1).trim();
          headers[key] = val;
        }
      }

      // 7. Handle Redirects (301, 302, 303, 307, 308) (Req 11.15, 11.16)
      if ([301, 302, 303, 307, 308].includes(statusCode)) {
        redirectCount++;
        if (redirectCount > MAX_REDIRECTS) {
          throw new FetchFail('redirect', 'exceeded max 3 redirects');
        }

        const location = headers['location'];
        if (!location) {
          throw new FetchFail('redirect', 'redirect missing location header');
        }

        // Resolve relative redirect against current URL
        currentUrl = new URL(location, currentUrl).toString();
        continue; // Next hop
      }

      // 8. Validate Content-Type (Req 11.19: text/html or application/xhtml+xml)
      const contentType = (headers['content-type'] || '').toLowerCase();
      const isHtml =
        contentType.includes('text/html') || contentType.includes('application/xhtml+xml');
      if (!isHtml) {
        throw new FetchFail('content-type', `unsupported content-type: ${contentType}`);
      }

      return {
        status: statusCode,
        headers,
        body: bodyPart,
        finalUrl: currentUrl,
      };
    }
  } finally {
    clearTimeout(deadlineTimeout);
  }
}
