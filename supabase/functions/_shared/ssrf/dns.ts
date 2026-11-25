// supabase/functions/_shared/ssrf/dns.ts
// DNS resolution with address-validation for SSRF protection (Task 23.2)
// Requirements: 11.11, 11.12, 11.25. Design lines 759-760, 782-784.

import { classifyIp } from './ip.ts';

export interface DnsHooks {
  resolve: (host: string, signal?: AbortSignal) => Promise<string[]>;
}

export interface DnsResolveResult {
  ok: boolean;
  addresses?: string[];
  pinnedIp?: string;
  error?: string;
}

/**
 * Resolves host addresses and verifies that every returned address is allowed.
 * Returns the first allowed IP as the pinned connection target.
 * Never called when EXTERNAL_FETCH_ENABLED=false (Req 11.25).
 */
export async function resolveAndValidateDns(
  host: string,
  signal?: AbortSignal,
  hooks?: DnsHooks
): Promise<DnsResolveResult> {
  // If the host is already an IP literal, validate directly
  const directClass = classifyIp(host);
  if (directClass === 'allowed') {
    return { ok: true, addresses: [host], pinnedIp: host };
  } else if (directClass === 'prohibited' && (host.includes('.') || host.includes(':'))) {
    return { ok: false, error: 'prohibited_literal' };
  }

  let addrs: string[] = [];

  if (hooks) {
    try {
      addrs = await hooks.resolve(host, signal);
    } catch (e: any) {
      return { ok: false, error: e?.message || 'dns_resolution_failed' };
    }
  } else {
    const DenoObj = (globalThis as any).Deno;
    if (typeof DenoObj?.resolveDns !== 'function') {
      return { ok: false, error: 'resolveDns_unavailable' };
    }

    let ok = false;
    for (const t of ['A', 'AAAA'] as const) {
      try {
        const records = await DenoObj.resolveDns(host, t, { signal });
        if (Array.isArray(records) && records.length > 0) {
          addrs.push(...records);
          ok = true;
        }
      } catch (e: any) {
        if (signal?.aborted) throw e;
      }
    }

    if (!ok || addrs.length === 0) {
      return { ok: false, error: 'no_dns_records' };
    }
  }

  // Req 11.12: If any resolved address is prohibited, refuse ALL connections to that host
  for (const addr of addrs) {
    if (classifyIp(addr) === 'prohibited') {
      return { ok: false, error: 'contains_prohibited_address' };
    }
  }

  // Pinned address: prefer IPv4 first, then IPv6 (design line 819)
  const v4 = addrs.find((a) => !a.includes(':'));
  const pinnedIp = v4 || addrs[0];

  return {
    ok: true,
    addresses: addrs,
    pinnedIp,
  };
}
