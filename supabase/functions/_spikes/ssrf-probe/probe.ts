// Spike S1 (throwaway): capability probe. Exports runProbe() so it can run under plain Deno
// (scripts/spikes/run-s1.ps1) and, after an OWNER-approved deploy, inside the hosted Edge Runtime.
import { classifyIp } from "./classifier.ts";
import { pinnedGet } from "./pinned_client.ts";

const TARGET_HOST = "example.com";
const DOH_URL = "https://cloudflare-dns.com/dns-query";

async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value?: T; error?: string }> {
  const t0 = performance.now();
  try {
    const value = await fn();
    return { ms: Math.round(performance.now() - t0), value };
  } catch (e) {
    return { ms: Math.round(performance.now() - t0), error: e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 200) : "error" };
  }
}

export async function runProbe() {
  const D = Deno as unknown as Record<string, unknown>;
  const report: Record<string, unknown> = {
    runtime: {
      deno: Deno.version?.deno,
      v8: Deno.version?.v8,
      typescript: Deno.version?.typescript,
      denoBuild: (D.build as Record<string, unknown> | undefined)?.os ?? null,
    },
    caps: {
      "typeof Deno.connect": typeof Deno.connect,
      "typeof Deno.startTls": typeof Deno.startTls,
      "typeof Deno.resolveDns": typeof Deno.resolveDns,
      "typeof Deno.listen": typeof Deno.listen,
    },
  };

  // 1. Native DNS
  const a = await timed(() => Deno.resolveDns(TARGET_HOST, "A"));
  const aaaa = await timed(() => Deno.resolveDns(TARGET_HOST, "AAAA"));
  report.resolveDns = { A: a, AAAA: aaaa };

  // 2. DoH lookup (fallback path; fetch to a fixed resolver host)
  report.doh = await timed(async () => {
    const r = await fetch(`${DOH_URL}?name=${TARGET_HOST}&type=A`, { headers: { accept: "application/dns-json" } });
    const j = await r.json();
    return { status: r.status, answers: (j.Answer ?? []).map((x: { data: string }) => x.data) };
  });

  // 3. Pinned HTTPS GET through the production client (resolve once, dial IP, startTls with hostname)
  report.pinnedGet = await timed(async () => {
    const r = await pinnedGet(`https://${TARGET_HOST}/`);
    return { status: r.status, contentType: r.contentType, bytes: r.body.length, dialed: r.dialed, resolveCalls: r.resolveCalls };
  });

  // 4. TLS verification is against the hostname, not the IP (explicit failure condition)
  const ip = (a.value ?? [])[0];
  if (ip) {
    const good = await timed(async () => {
      const c = await Deno.connect({ hostname: ip, port: 443 });
      const t = await Deno.startTls(c, { hostname: TARGET_HOST });
      const h = await t.handshake();
      t.close();
      return { alpn: h.alpnProtocol ?? null };
    });
    const wrong = await timed(async () => {
      const c = await Deno.connect({ hostname: ip, port: 443 });
      try {
        const t = await Deno.startTls(c, { hostname: "wrong-host.invalid" });
        await t.handshake();
        t.close();
      } catch (e) {
        try { c.close(); } catch { /* closed */ }
        throw e;
      }
    });
    const ipAsName = await timed(async () => {
      const c = await Deno.connect({ hostname: ip, port: 443 });
      try {
        const t = await Deno.startTls(c, { hostname: ip });
        await t.handshake();
        t.close();
      } catch (e) {
        try { c.close(); } catch { /* closed */ }
        throw e;
      }
    });
    report.tls = {
      correctHostname_handshake: good,
      wrongHostname_mustFail: { ...wrong, failedAsRequired: wrong.error !== undefined },
      ipLiteralAsName_mustFail: { ...ipAsName, failedAsRequired: ipAsName.error !== undefined },
    };
  }

  // 5. Fail-closed samples through the production client
  const refuse = async (u: string) => {
    const r = await timed(() => pinnedGet(u));
    return { error: r.error ? r.error.split(": ").slice(1).join(": ") : null, ms: r.ms };
  };
  report.refusals = {
    "http://127.0.0.1/": await refuse("http://127.0.0.1/"),
    "http://localhost/": await refuse("http://localhost/"),
    "http://[::ffff:7f00:1]/": await refuse("http://[::ffff:7f00:1]/"),
    "https://example.com:8443/": await refuse("https://example.com:8443/"),
  };
  // Certificate validation against the hostname (harmless public test hosts run by badssl.com).
  // The pinned path must reject these even though the TCP connection goes to a literal IP.
  const badCert = async (host: string) => {
    const r = await timed(() => pinnedGet(`https://${host}/`));
    return { rejected: r.error !== undefined, error: r.error ?? null, ms: r.ms };
  };
  report.badCerts = {
    "wrong.host.badssl.com": await badCert("wrong.host.badssl.com"),
    "expired.badssl.com": await badCert("expired.badssl.com"),
    "self-signed.badssl.com": await badCert("self-signed.badssl.com"),
    "untrusted-root.badssl.com": await badCert("untrusted-root.badssl.com"),
  };
  // Raw API error text (names only, no secrets) to show the underlying reason for wrong.host.
  const bsIp = (await timed(() => Deno.resolveDns("wrong.host.badssl.com", "A"))).value?.[0];
  if (bsIp) {
    report.rawStartTlsWrongHost = await timed(async () => {
      const c = await Deno.connect({ hostname: bsIp, port: 443 });
      try {
        const t = await Deno.startTls(c, { hostname: "wrong.host.badssl.com" });
        await t.handshake();
        t.close();
      } catch (e) {
        try { c.close(); } catch { /* closed */ }
        throw e;
      }
    });
  }
  report.classifierSamples = {
    "169.254.169.254": classifyIp("169.254.169.254"),
    "8.8.8.8": classifyIp("8.8.8.8"),
    "64:ff9b::7f00:1": classifyIp("64:ff9b::7f00:1"),
  };
  return report;
}
