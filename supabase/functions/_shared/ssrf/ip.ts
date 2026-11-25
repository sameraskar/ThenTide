// supabase/functions/_shared/ssrf/ip.ts
// Strict Prohibited_Address classifier for SSRF protection (Task 23.2)
// Requirements: 11.12, 23.25. Design lines 808-820.

export type IpClass = 'allowed' | 'prohibited';

/** Strict dotted-quad parse: four decimal octets 0-255, no leading zeros unless single '0'. */
export function parseIPv4(s: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const out: number[] = [];
  for (let i = 1; i <= 4; i++) {
    const p = m[i]!;
    if (p.length > 1 && p.startsWith('0')) return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

/** RFC 4291 text form (with `::` and optional dotted IPv4 tail) to 16 bytes. */
export function parseIPv6(input: string): number[] | null {
  let s = input;
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (s.length === 0 || s.includes('%') || !/^[0-9a-fA-F:.]+$/.test(s)) return null;

  let tail: number[] | null = null;
  const lastColon = s.lastIndexOf(':');
  if (lastColon < 0) return null;

  if (s.includes('.')) {
    tail = parseIPv4(s.slice(lastColon + 1));
    if (!tail) return null;
    s = s.slice(0, lastColon + 1) + '0:0'; // placeholder for two 16-bit groups
  }

  const dbl = s.split('::');
  if (dbl.length > 2) return null;

  const toGroups = (part: string): number[] | null => {
    if (part === '') return [];
    const gs: number[] = [];
    for (const g of part.split(':')) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      gs.push(parseInt(g, 16));
    }
    return gs;
  };

  let groups: number[];
  if (dbl.length === 2) {
    const head = toGroups(dbl[0]!);
    const rest = toGroups(dbl[1]!);
    if (!head || !rest) return null;
    const missing = 8 - head.length - rest.length;
    if (missing < 1) return null; // "::" must expand to at least 1 group
    groups = [...head, ...new Array(missing).fill(0), ...rest];
  } else {
    const g = toGroups(s);
    if (!g || g.length !== 8) return null;
    groups = g;
  }

  if (groups.length !== 8) return null;
  if (tail) {
    groups[6] = (tail[0]! << 8) | tail[1]!;
    groups[7] = (tail[2]! << 8) | tail[3]!;
  }

  const bytes: number[] = [];
  for (const g of groups) bytes.push(g >> 8, g & 0xff);
  return bytes;
}

function v4InCidr(b: number[], base: number[], bits: number): boolean {
  const a = ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
  const c = ((base[0]! << 24) | (base[1]! << 16) | (base[2]! << 8) | base[3]!) >>> 0;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return ((a & mask) >>> 0) === ((c & mask) >>> 0);
}

const V4_PROHIBITED: Array<[number[], number]> = [
  [[0, 0, 0, 0], 8],       // 0.0.0.0/8 "this network"
  [[10, 0, 0, 0], 8],      // 10.0.0.0/8 private
  [[100, 64, 0, 0], 10],   // 100.64.0.0/10 shared CGNAT
  [[127, 0, 0, 0], 8],     // 127.0.0.0/8 loopback
  [[169, 254, 0, 0], 16],  // 169.254.0.0/16 link-local
  [[172, 16, 0, 0], 12],   // 172.16.0.0/12 private
  [[192, 0, 0, 0], 24],    // 192.0.0.0/24 IETF assignments
  [[192, 0, 2, 0], 24],    // 192.0.2.0/24 documentation
  [[192, 168, 0, 0], 16],  // 192.168.0.0/16 private
  [[198, 18, 0, 0], 15],   // 198.18.0.0/15 benchmarking
  [[198, 51, 100, 0], 24], // 198.51.100.0/24 documentation
  [[203, 0, 113, 0], 24],  // 203.0.113.0/24 documentation
  [[224, 0, 0, 0], 4],     // 224.0.0.0/4 multicast
  [[240, 0, 0, 0], 4],     // 240.0.0.0/4 reserved
  [[255, 255, 255, 255], 32], // 255.255.255.255 broadcast
];

export function classifyIPv4Bytes(b: number[]): IpClass {
  return V4_PROHIBITED.some(([base, bits]) => v4InCidr(b, base, bits)) ? 'prohibited' : 'allowed';
}

function prefixZero(b: number[], n: number): boolean {
  for (let i = 0; i < n; i++) {
    if (b[i] !== 0) return false;
  }
  return true;
}

export function classifyIPv6Bytes(b: number[]): IpClass {
  if (b.length !== 16) return 'prohibited';

  // :: and ::1 (loopback / unspecified)
  if (prefixZero(b, 15) && (b[15] === 0 || b[15] === 1)) return 'prohibited';

  // ::/96 IPv4-compatible (deprecated block, fail closed)
  if (prefixZero(b, 12)) return 'prohibited';

  // ::ffff:0:0/96 IPv4-mapped
  if (prefixZero(b, 10) && b[10] === 0xff && b[11] === 0xff) {
    return classifyIPv4Bytes(b.slice(12));
  }

  // 64:ff9b::/96 NAT64
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && prefixZero(b.slice(4), 8)) {
    return classifyIPv4Bytes(b.slice(12));
  }

  // 64:ff9b:1::/48 local-use NAT64 (hardening)
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b[4] === 0 && b[5] === 1) {
    return 'prohibited';
  }

  // fc00::/7 unique-local
  if ((b[0]! & 0xfe) === 0xfc) return 'prohibited';

  // fe80::/10 link-local
  if (b[0] === 0xfe && (b[1]! & 0xc0) === 0x80) return 'prohibited';

  // ff00::/8 multicast
  if (b[0] === 0xff) return 'prohibited';

  // 2001:db8::/32 documentation
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return 'prohibited';

  // 2001::/32 Teredo (hardening)
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) return 'prohibited';

  // 2002::/16 6to4 (hardening: check embedded IPv4)
  if (b[0] === 0x20 && b[1] === 0x02) return classifyIPv4Bytes(b.slice(2, 6));

  // 100::/64 discard-only (hardening)
  if (b[0] === 0x01 && b[1] === 0 && prefixZero(b.slice(2), 6)) return 'prohibited';

  return 'allowed';
}

/**
 * Classifies an IP address literal as 'allowed' or 'prohibited'.
 * Any unparseable input fails closed and returns 'prohibited'.
 */
export function classifyIp(addr: string): IpClass {
  const v4 = parseIPv4(addr);
  if (v4) return classifyIPv4Bytes(v4);
  const v6 = parseIPv6(addr);
  if (v6) return classifyIPv6Bytes(v6);
  return 'prohibited';
}
