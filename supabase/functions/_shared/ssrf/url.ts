// supabase/functions/_shared/ssrf/url.ts
// URL validation and normalization for SSRF protection (Task 23.2)
// Requirements: 11.5, 11.10, 11.12. Design lines 798-807.

export type FailCategory =
  | 'validation'
  | 'prohibited'
  | 'redirect'
  | 'timeout'
  | 'size'
  | 'content-type'
  | 'network'
  | 'unsupported';

export class FetchFail extends Error {
  constructor(public category: FailCategory, detail = '') {
    super(detail ? `${category}: ${detail}` : category);
  }
}

export interface ParsedUrl {
  url: URL;
  host: string;
  port: number;
  https: boolean;
  literal: boolean;
}

export function isLocalhostName(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return h === 'localhost' || h.endsWith('.localhost');
}

/**
 * Validates and normalizes source URLs per Req 11.5, 11.10, and 11.12.
 * Rejects empty input, length > 2048, malformed URLs, non-http(s) schemes, credentials,
 * non-standard ports (other than 80 for http or 443 for https), and localhost hostnames.
 */
export function validateUrl(raw: string): ParsedUrl {
  if (!raw || raw.length === 0 || raw.length > 2048) {
    throw new FetchFail('validation', 'length');
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchFail('validation', 'malformed');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FetchFail('validation', 'scheme');
  }

  if (url.username !== '' || url.password !== '') {
    throw new FetchFail('validation', 'credentials');
  }

  const https = url.protocol === 'https:';
  const defPort = https ? 443 : 80;
  const port = url.port === '' ? defPort : Number(url.port);
  if (port !== defPort || Number.isNaN(port)) {
    throw new FetchFail('validation', 'port');
  }

  const host = url.hostname.startsWith('[') && url.hostname.endsWith(']')
    ? url.hostname.slice(1, -1)
    : url.hostname;

  if (isLocalhostName(host)) {
    throw new FetchFail('prohibited', 'localhost');
  }

  const literal = host.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);

  return {
    url,
    host,
    port,
    https,
    literal,
  };
}
