// supabase/functions/_shared/ssrf/capabilities.ts
// Runtime capability detector for SSRF IP-pinning (Task 23.2)
// Requirements: 11.13, 11.14. Design lines 761-773.

export interface RuntimeCapabilities {
  connect: boolean;
  startTls: boolean;
  resolveDns: boolean;
}

export const caps: RuntimeCapabilities = {
  connect: typeof (globalThis as any).Deno?.connect === 'function',
  startTls: typeof (globalThis as any).Deno?.startTls === 'function',
  resolveDns: typeof (globalThis as any).Deno?.resolveDns === 'function',
};

export const pinningAvailable: boolean = caps.connect && caps.startTls;
