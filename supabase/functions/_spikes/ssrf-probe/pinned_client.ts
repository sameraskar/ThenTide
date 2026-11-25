// Spike S1 (throwaway): SSRF-safe pinned HTTP/1.1 client over Deno.connect + Deno.startTls.
// Resolve once per hop, validate every address, then dial ONLY a validated IP literal.
import { classifyIp, isLocalhostName, parseIPv4, parseIPv6 } from "./classifier.ts";

export type FailCategory =
  | "validation"
  | "prohibited"
  | "redirect"
  | "timeout"
  | "size"
  | "content-type"
  | "network"
  | "unsupported";

export class FetchFail extends Error {
  constructor(public category: FailCategory, detail = "") {
    super(detail ? `${category}: ${detail}` : category);
  }
}

export interface Hooks {
  /** DNS: returns A and AAAA strings. Production: Deno.resolveDns. */
  resolve: (host: string, signal: AbortSignal) => Promise<string[]>;
  /** Dial an IP literal. Production: Deno.connect. Tests may reroute. */
  dial: (ip: string, port: number) => Promise<Deno.Conn>;
  /** TLS upgrade with SNI/verification hostname. Production: Deno.startTls. */
  startTls: (conn: Deno.Conn, hostname: string) => Promise<Deno.Conn>;
}

export const MAX_BODY = 2_097_152;
export const MAX_REDIRECTS = 3;
export const DEADLINE_MS = 10_000;
const MAX_HEADER_BYTES = 16 * 1024;

export const prodHooks: Hooks = {
  resolve: async (host, signal) => {
    const out: string[] = [];
    let ok = false;
    for (const t of ["A", "AAAA"] as const) {
      try {
        out.push(...(await Deno.resolveDns(host, t, { signal })));
        ok = true;
      } catch (e) {
        if (signal.aborted) throw e;
        // NoData for one record type is normal; need at least one type to succeed.
      }
    }
    if (!ok) throw new Error("dns failed");
    return out;
  },
  dial: (ip, port) => Deno.connect({ hostname: ip, port, transport: "tcp" }),
  startTls: (conn, hostname) => Deno.startTls(conn as Deno.TcpConn, { hostname }),
};

export interface Parsed {
  url: URL;
  host: string; // hostname without brackets
  port: number;
  https: boolean;
  literal: boolean;
}

/** Req 11.5/11.10/11.12 URL checks (steps 1-7 of the design). */
export function validateUrl(raw: string): Parsed {
  if (raw.length === 0 || raw.length > 2048) throw new FetchFail("validation", "length");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchFail("validation", "malformed");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new FetchFail("validation", "scheme");
  if (url.username !== "" || url.password !== "") throw new FetchFail("validation", "credentials");
  const https = url.protocol === "https:";
  const defPort = https ? 443 : 80;
  const port = url.port === "" ? defPort : Number(url.port);
  if (port !== defPort) throw new FetchFail("validation", "port");
  const host = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
  if (isLocalhostName(host)) throw new FetchFail("prohibited", "localhost");
  const literal = parseIPv4(host) !== null || parseIPv6(host) !== null || url.hostname.startsWith("[");
  if (literal && classifyIp(host) === "prohibited") throw new FetchFail("prohibited", "literal");
  return { url, host, port, https, literal };
}

class Reader {
  buf = new Uint8Array(0);
  constructor(private conn: Deno.Conn) {}
  async fill(): Promise<boolean> {
    const chunk = new Uint8Array(16 * 1024);
    const n = await this.conn.read(chunk);
    if (n === null) return false;
    const nb = new Uint8Array(this.buf.length + n);
    nb.set(this.buf);
    nb.set(chunk.subarray(0, n), this.buf.length);
    this.buf = nb;
    return true;
  }
  take(n: number): Uint8Array {
    const out = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n);
    return out;
  }
}

function indexOfSeq(b: Uint8Array, seq: number[]): number {
  outer: for (let i = 0; i + seq.length <= b.length; i++) {
    for (let j = 0; j < seq.length; j++) if (b[i + j] !== seq[j]) continue outer;
    return i;
  }
  return -1;
}

export interface Result {
  status: number;
  finalUrl: string;
  contentType: string;
  body: Uint8Array;
  hops: number;
  /** Every IP dialed, in order (evidence for pinning tests). */
  dialed: string[];
  resolveCalls: number;
}

export async function pinnedGet(
  startUrl: string,
  hooks: Hooks = prodHooks,
  deadlineMs = DEADLINE_MS,
): Promise<Result> {
  const ac = new AbortController();
  let timedOut = false;
  let current = null as Deno.Conn | null;
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
    try {
      current?.close();
    } catch { /* already closed */ }
  }, deadlineMs);
  const dialed: string[] = [];
  let resolveCalls = 0;
  try {
    let target = startUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const p = validateUrl(target);
      let ips: string[];
      if (p.literal) {
        ips = [p.host];
      } else {
        resolveCalls++;
        ips = await hooks.resolve(p.host, ac.signal);
        if (ips.length === 0) throw new FetchFail("network", "no addresses");
        // validate EVERY address before any connection (Req 11.11/11.12)
        if (ips.some((ip) => classifyIp(ip) === "prohibited")) throw new FetchFail("prohibited", "resolved");
      }
      const res = await exchange(p, ips, hooks, dialed, (c) => (current = c));
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        if (!res.location) throw new FetchFail("redirect", "no location");
        if (hop === MAX_REDIRECTS) throw new FetchFail("redirect", "too many");
        try {
          target = new URL(res.location, p.url).toString();
        } catch {
          throw new FetchFail("redirect", "bad location");
        }
        continue;
      }
      const ct = res.contentType.split(";")[0].trim().toLowerCase();
      if (ct !== "text/html" && ct !== "application/xhtml+xml") throw new FetchFail("content-type", ct);
      return {
        status: res.status,
        finalUrl: p.url.toString(),
        contentType: ct,
        body: res.body,
        hops: hop,
        dialed,
        resolveCalls,
      };
    }
    throw new FetchFail("redirect", "too many");
  } catch (e) {
    if (timedOut) throw new FetchFail("timeout");
    if (e instanceof FetchFail) throw e;
    throw new FetchFail("network", e instanceof Error ? e.name : "error");
  } finally {
    clearTimeout(timer);
    try {
      current?.close();
    } catch { /* ignore */ }
  }
}

async function exchange(
  p: Parsed,
  ips: string[],
  hooks: Hooks,
  dialed: string[],
  setConn: (c: Deno.Conn) => void,
): Promise<{ status: number; location: string; contentType: string; body: Uint8Array }> {
  let conn: Deno.Conn | null = null;
  let lastErr: unknown;
  for (const ip of ips) {
    try {
      dialed.push(ip);
      conn = await hooks.dial(ip, p.port);
      setConn(conn);
      if (p.https) {
        // Certificate and SNI are checked against the ORIGINAL hostname, not the IP.
        conn = await hooks.startTls(conn, p.host);
        setConn(conn);
      }
      break;
    } catch (e) {
      lastErr = e;
      conn = null;
    }
  }
  if (!conn) throw lastErr instanceof Error ? lastErr : new FetchFail("network", "connect");
  const hostHeader = p.url.host;
  const path = (p.url.pathname || "/") + p.url.search;
  const req = `GET ${path} HTTP/1.1\r\nHost: ${hostHeader}\r\nUser-Agent: ThenTideBot/0.1\r\n` +
    `Accept: text/html,application/xhtml+xml\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n`;
  await conn.write(new TextEncoder().encode(req));

  const r = new Reader(conn);
  let headEnd = -1;
  while ((headEnd = indexOfSeq(r.buf, [13, 10, 13, 10])) < 0) {
    if (r.buf.length > MAX_HEADER_BYTES) throw new FetchFail("size", "headers");
    if (!(await r.fill())) throw new FetchFail("network", "eof in headers");
  }
  const head = new TextDecoder().decode(r.take(headEnd));
  r.take(4);
  const lines = head.split("\r\n");
  const m = /^HTTP\/1\.[01] (\d{3})/.exec(lines[0]);
  if (!m) throw new FetchFail("network", "bad status line");
  const status = Number(m[1]);
  const h = new Map<string, string>();
  for (const l of lines.slice(1)) {
    const i = l.indexOf(":");
    if (i > 0) h.set(l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim());
  }
  const location = h.get("location") ?? "";
  const contentType = h.get("content-type") ?? "";
  if ([301, 302, 303, 307, 308].includes(status)) {
    conn.close();
    return { status, location, contentType, body: new Uint8Array(0) };
  }
  const ct = contentType.split(";")[0].trim().toLowerCase();
  if (ct !== "text/html" && ct !== "application/xhtml+xml") {
    conn.close();
    return { status, location, contentType, body: new Uint8Array(0) }; // caller rejects
  }
  const cl = h.get("content-length");
  if (cl !== undefined && Number(cl) > MAX_BODY) throw new FetchFail("size", "content-length");
  const chunks: Uint8Array[] = [];
  let total = 0;
  const push = (b: Uint8Array) => {
    total += b.length;
    if (total > MAX_BODY) throw new FetchFail("size", "body");
    chunks.push(b.slice());
  };
  if ((h.get("transfer-encoding") ?? "").toLowerCase().includes("chunked")) {
    for (;;) {
      let le: number;
      while ((le = indexOfSeq(r.buf, [13, 10])) < 0) {
        if (r.buf.length > 1024) throw new FetchFail("network", "chunk header");
        if (!(await r.fill())) throw new FetchFail("network", "eof in chunk");
      }
      const size = parseInt(new TextDecoder().decode(r.take(le)).split(";")[0].trim(), 16);
      r.take(2);
      if (Number.isNaN(size)) throw new FetchFail("network", "bad chunk");
      if (size === 0) break;
      if (total + size > MAX_BODY) throw new FetchFail("size", "body");
      while (r.buf.length < size + 2) if (!(await r.fill())) throw new FetchFail("network", "eof in chunk");
      push(r.take(size));
      r.take(2);
    }
  } else if (cl !== undefined) {
    let remaining = Number(cl);
    while (remaining > 0) {
      if (r.buf.length === 0 && !(await r.fill())) throw new FetchFail("network", "eof in body");
      const b = r.take(Math.min(remaining, r.buf.length));
      remaining -= b.length;
      push(b);
    }
  } else {
    for (;;) {
      if (r.buf.length > 0) push(r.take(r.buf.length));
      if (!(await r.fill())) break;
    }
  }
  conn.close();
  const body = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    body.set(c, o);
    o += c.length;
  }
  return { status, location, contentType, body };
}
