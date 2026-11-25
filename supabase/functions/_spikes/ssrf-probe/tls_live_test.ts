// Spike S1: TLS hostname/SNI and certificate validation, LIVE (public test hosts only).
// Hosts: example.com and *.badssl.com. Needs unrestricted --allow-net because the pinned client dials
// resolved IP literals. Run: deno test --allow-net tls_live_test.ts  (see scripts/spikes/run-s1.ps1)
import { pinnedGet, FetchFail } from "./pinned_client.ts";

async function firstA(host: string): Promise<string> {
  const a = await Deno.resolveDns(host, "A");
  if (a.length === 0) throw new Error(`no A record for ${host}`);
  return a[0];
}

async function handshake(ip: string, hostname: string): Promise<void> {
  const c = await Deno.connect({ hostname: ip, port: 443 });
  try {
    const t = await Deno.startTls(c, { hostname });
    await t.handshake();
    t.close();
  } catch (e) {
    try { c.close(); } catch { /* already closed */ }
    throw e;
  }
}

async function rejects(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
  throw new Error("expected rejection, but the call succeeded");
}

// Certificate validation through the production pinned client (dials an IP, verifies against the host name).
for (const host of ["wrong.host.badssl.com", "expired.badssl.com", "self-signed.badssl.com", "untrusted-root.badssl.com"]) {
  Deno.test(`pinnedGet rejects bad certificate: ${host}`, async () => {
    try {
      await pinnedGet(`https://${host}/`);
    } catch (e) {
      if (!(e instanceof FetchFail)) throw e;
      if (e.category !== "network") throw new Error(`unexpected category ${e.category}`);
      return;
    }
    throw new Error(`${host} was accepted`);
  });
}

Deno.test({ name: "raw startTls: wrong hostname certificate is rejected as NotValidForName", sanitizeResources: false, fn: async () => {
  const ip = await firstA("wrong.host.badssl.com");
  const msg = await rejects(handshake(ip, "wrong.host.badssl.com"));
  if (!/NotValidForName/.test(msg)) throw new Error(`unexpected error: ${msg}`);
}});

Deno.test({ name: "raw startTls: expired / self-signed / untrusted-root are rejected", sanitizeResources: false, fn: async () => {
  for (const h of ["expired.badssl.com", "self-signed.badssl.com", "untrusted-root.badssl.com"]) {
    const msg = await rejects(handshake(await firstA(h), h));
    if (!/invalid peer certificate/i.test(msg)) throw new Error(`${h}: unexpected error: ${msg}`);
  }
}});

// example.com is served only when the client sends the right SNI (shared edge IP).
Deno.test({ name: "SNI-only host: IP + correct hostname succeeds; wrong SNI and IP-as-name fail", sanitizeResources: false, fn: async () => {
  const ip = await firstA("example.com");
  await handshake(ip, "example.com");
  await rejects(handshake(ip, "wrong-host.invalid"));
  await rejects(handshake(ip, ip));
}});
