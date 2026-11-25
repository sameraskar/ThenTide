// Functional tests for the pinned client against loopback servers started here (127.0.0.1 only).
// Production code path is used unchanged except the two injected hooks:
//   resolve: scripted DNS answers (so rebinding can be simulated)
//   dial:    records the IP the client asked for, then physically dials the local test server.
import { deepStrictEqual, strictEqual } from "node:assert";
import { FetchFail, type Hooks, MAX_BODY, pinnedGet, prodHooks } from "./pinned_client.ts";

const HTML = { "content-type": "text/html; charset=utf-8" };
const PAGE = "<html><head><title>t</title></head></html>";

interface Srv {
  port: number;
  seen: string[]; // "host path"
  stop: () => Promise<void>;
}

function start(handler: (req: Request, host: string, path: string) => Response | Promise<Response>): Srv {
  const seen: string[] = [];
  let port = 0;
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: (a) => (port = a.port) }, (req) => {
    const u = new URL(req.url);
    const host = req.headers.get("host") ?? "";
    seen.push(`${host} ${u.pathname}`);
    return handler(req, host, u.pathname);
  });
  return { get port() { return port; }, seen, stop: () => server.shutdown() } as Srv;
}

function hooks(srv: Srv, answers: (host: string, call: number) => string[]) {
  const dialed: string[] = [];
  const calls = new Map<string, number>();
  const h: Hooks = {
    resolve: (host) => {
      const n = (calls.get(host) ?? 0) + 1;
      calls.set(host, n);
      return Promise.resolve(answers(host, n));
    },
    dial: (ip) => {
      dialed.push(ip);
      return Deno.connect({ hostname: "127.0.0.1", port: srv.port });
    },
    startTls: prodHooks.startTls,
  };
  return { h, dialed, calls };
}

async function expectFail(p: Promise<unknown>, category: string) {
  try {
    await p;
  } catch (e) {
    strictEqual(e instanceof FetchFail ? e.category : "other:" + e, category);
    return;
  }
  throw new Error("expected failure " + category);
}

Deno.test("happy path: resolves once, dials only the validated IP, returns html", async () => {
  const s = start(() => new Response(PAGE, { headers: HTML }));
  try {
    const { h, dialed, calls } = hooks(s, () => ["93.184.216.34"]);
    const r = await pinnedGet("http://site.test/a?x=1", h);
    strictEqual(r.status, 200);
    strictEqual(new TextDecoder().decode(r.body), PAGE);
    deepStrictEqual(dialed, ["93.184.216.34"]);
    strictEqual(calls.get("site.test"), 1);
    strictEqual(s.seen[0], "site.test /a");
  } finally {
    await s.stop();
  }
});

Deno.test("no cookies/authorization are sent (Req 11.21)", async () => {
  let headers = "";
  const s = start((req) => {
    headers = [...req.headers.keys()].join(",");
    return new Response(PAGE, { headers: HTML });
  });
  try {
    await pinnedGet("http://site.test/", hooks(s, () => ["8.8.8.8"]).h);
    strictEqual(/cookie|authorization/i.test(headers), false, headers);
  } finally {
    await s.stop();
  }
});

Deno.test("DNS rebinding: second resolution is never used (single hop)", async () => {
  const s = start(() => new Response(PAGE, { headers: HTML }));
  try {
    // first answer public, any later answer loopback
    const { h, dialed, calls } = hooks(s, (_h, n) => (n === 1 ? ["8.8.8.8"] : ["127.0.0.1"]));
    const r = await pinnedGet("http://rebind.test/", h);
    deepStrictEqual(dialed, ["8.8.8.8"]);
    strictEqual(calls.get("rebind.test"), 1, "exactly one resolution for the hop");
    strictEqual(r.resolveCalls, 1);
  } finally {
    await s.stop();
  }
});

Deno.test("DNS rebinding across redirect: each hop resolves once, loopback answer on a re-resolution is never dialed", async () => {
  const s = start((_r, host, path) =>
    host === "a.test" && path === "/"
      ? new Response(null, { status: 302, headers: { location: "http://b.test/final" } })
      : new Response(PAGE, { headers: HTML })
  );
  try {
    const { h, dialed, calls } = hooks(s, (_h, n) => (n === 1 ? ["8.8.4.4"] : ["127.0.0.1"]));
    const r = await pinnedGet("http://a.test/", h);
    deepStrictEqual(dialed, ["8.8.4.4", "8.8.4.4"]);
    strictEqual(calls.get("a.test"), 1);
    strictEqual(calls.get("b.test"), 1);
    strictEqual(r.hops, 1);
  } finally {
    await s.stop();
  }
});

Deno.test("any prohibited address in the answer set blocks every connection (Req 11.12)", async () => {
  const s = start(() => new Response(PAGE, { headers: HTML }));
  try {
    const { h, dialed } = hooks(s, () => ["8.8.8.8", "10.0.0.5"]);
    await expectFail(pinnedGet("http://mixed.test/", h), "prohibited");
    strictEqual(dialed.length, 0);
    strictEqual(s.seen.length, 0);
    const v6 = hooks(s, () => ["2606:4700::1", "::ffff:127.0.0.1"]);
    await expectFail(pinnedGet("http://mixed6.test/", v6.h), "prohibited");
    strictEqual(v6.dialed.length, 0);
  } finally {
    await s.stop();
  }
});

Deno.test("literal / localhost URLs are refused without DNS or dial", async () => {
  const s = start(() => new Response(PAGE, { headers: HTML }));
  try {
    for (
      const u of [
        "http://127.0.0.1/", "http://localhost/", "http://foo.localhost/", "http://[::1]/", "http://2130706433/",
        "http://0x7f.1/", "http://169.254.169.254/latest/meta-data/", "http://[::ffff:127.0.0.1]/", "http://[64:ff9b::7f00:1]/",
        "http://10.1.2.3/", "http://0/",
      ]
    ) {
      const { h, dialed, calls } = hooks(s, () => ["8.8.8.8"]);
      await expectFail(pinnedGet(u, h), "prohibited");
      strictEqual(dialed.length, 0, u);
      strictEqual(calls.size, 0, u);
    }
    for (const u of ["http://x.test:8080/", "https://x.test:80/", "http://x.test:443/", "ftp://x.test/", "http://u:p@x.test/", "not a url"]) {
      const { h, dialed } = hooks(s, () => ["8.8.8.8"]);
      await expectFail(pinnedGet(u, h), "validation");
      strictEqual(dialed.length, 0, u);
    }
  } finally {
    await s.stop();
  }
});

Deno.test("redirects: 3 followed, 4th fails (Req 11.15/11.16)", async () => {
  const s = start((_r, _h, path) => {
    const n = Number(path.slice(1));
    if (Number.isNaN(n)) return new Response(PAGE, { headers: HTML });
    const next = n >= (s2.limit) ? "/ok" : `/${n + 1}`;
    return new Response(null, { status: 301, headers: { location: next } });
  });
  const s2 = { limit: 3 };
  try {
    // /0 -> /1 -> /2 -> /3 -> /ok  = 4 redirects? make exact: /0->/1->/2->/ok = 3 redirects
    s2.limit = 2;
    const ok = await pinnedGet("http://r.test/0", hooks(s, () => ["8.8.8.8"]).h);
    strictEqual(ok.hops, 3);
    s2.limit = 3; // /0->/1->/2->/3->/ok = 4 redirects
    await expectFail(pinnedGet("http://r.test/0", hooks(s, () => ["8.8.8.8"]).h), "redirect");
  } finally {
    await s.stop();
  }
});

Deno.test("redirect to private / loopback / metadata / bad-port targets is blocked, no connection made", async () => {
  const targets = [
    "http://10.0.0.1/", "http://169.254.169.254/latest/meta-data/", "http://localhost/", "http://[::1]/",
    "http://127.0.0.1:8080/", "http://[::ffff:a00:1]/", "http://internal.test/", "ftp://x.test/",
  ];
  for (const t of targets) {
    const s = start((_r, host) =>
      host === "start.test"
        ? new Response(null, { status: 302, headers: { location: t } })
        : new Response("SECRET", { headers: HTML })
    );
    try {
      // internal.test resolves to a private address
      const { h, dialed } = hooks(s, (host) => (host === "internal.test" ? ["192.168.1.10"] : ["8.8.8.8"]));
      let failed = "";
      try {
        await pinnedGet("http://start.test/", h);
      } catch (e) {
        failed = e instanceof FetchFail ? e.category : "other";
      }
      strictEqual(failed === "prohibited" || failed === "validation", true, `${t} -> ${failed}`);
      deepStrictEqual(dialed, ["8.8.8.8"], t); // only the first hop was ever dialed
      strictEqual(s.seen.length, 1, t);
    } finally {
      await s.stop();
    }
  }
});

Deno.test("redirect with relative Location is resolved and revalidated", async () => {
  const s = start((_r, _h, p) =>
    p === "/" ? new Response(null, { status: 307, headers: { location: "/next" } }) : new Response(PAGE, { headers: HTML })
  );
  try {
    const r = await pinnedGet("http://rel.test/", hooks(s, () => ["8.8.8.8"]).h);
    strictEqual(r.finalUrl, "http://rel.test/next");
  } finally {
    await s.stop();
  }
});

Deno.test("content-type check (Req 11.19)", async () => {
  for (const [ct, ok] of [["text/html", true], ["text/html; charset=iso-8859-1", true], ["application/xhtml+xml", true], ["TEXT/HTML", true],
    ["text/plain", false], ["application/json", false], ["image/png", false], ["", false]] as const) {
    const s = start(() => new Response(PAGE, { headers: ct ? { "content-type": ct } : {} }));
    try {
      const p = pinnedGet("http://ct.test/", hooks(s, () => ["8.8.8.8"]).h);
      if (ok) strictEqual((await p).status, 200);
      else await expectFail(p, "content-type");
    } finally {
      await s.stop();
    }
  }
});

Deno.test("size cap 2 MiB (Req 11.18): boundary, content-length, and unbounded chunked stream", async () => {
  const exact = new Uint8Array(MAX_BODY).fill(97);
  const over = new Uint8Array(MAX_BODY + 1).fill(97);
  let cancelled = false;
  const s = start((_r, _h, p) => {
    if (p === "/exact") return new Response(exact, { headers: HTML });
    if (p === "/over") return new Response(over, { headers: HTML });
    // unbounded chunked stream, no content-length
    const chunk = new Uint8Array(64 * 1024).fill(98);
    return new Response(
      new ReadableStream({
        pull(c) {
          c.enqueue(chunk);
        },
        cancel() {
          cancelled = true;
        },
      }),
      { headers: HTML },
    );
  });
  try {
    const h = hooks(s, () => ["8.8.8.8"]).h;
    const r = await pinnedGet("http://big.test/exact", h);
    strictEqual(r.body.length, MAX_BODY);
    await expectFail(pinnedGet("http://big.test/over", h), "size");
    const t0 = performance.now();
    await expectFail(pinnedGet("http://big.test/stream", h), "size");
    const dt = performance.now() - t0;
    console.log(`  unbounded stream aborted after ${dt.toFixed(0)} ms; server saw cancel=${cancelled}`);
    strictEqual(dt < 5000, true);
  } finally {
    await s.stop();
  }
});

Deno.test("timeout: hanging server aborted at the 10 s deadline (Req 11.17)", async () => {
  // never responds; settles only when the client drops the connection (so shutdown can finish)
  const s = start((req) => new Promise<Response>((res) => req.signal.addEventListener("abort", () => res(new Response(null)))));
  try {
    const t0 = performance.now();
    await expectFail(pinnedGet("http://hang.test/", hooks(s, () => ["8.8.8.8"]).h), "timeout");
    const dt = performance.now() - t0;
    console.log(`  hang aborted after ${dt.toFixed(0)} ms (default deadline)`);
    strictEqual(dt >= 9900 && dt < 11500, true, `elapsed ${dt}`);
  } finally {
    await s.stop();
  }
});

Deno.test("timeout covers slow-drip body and the whole redirect chain", async () => {
  const s = start((_r, _h, p) => {
    if (p === "/") return new Response(null, { status: 302, headers: { location: "/drip" } });
    return new Response(
      new ReadableStream({
        async pull(c) {
          await new Promise((r) => setTimeout(r, 200));
          c.enqueue(new TextEncoder().encode("x"));
        },
      }),
      { headers: HTML },
    );
  });
  try {
    const t0 = performance.now();
    await expectFail(pinnedGet("http://drip.test/", hooks(s, () => ["8.8.8.8"]).h, 1500), "timeout");
    const dt = performance.now() - t0;
    console.log(`  slow-drip aborted after ${dt.toFixed(0)} ms (deadline 1500)`);
    strictEqual(dt >= 1400 && dt < 3000, true, `elapsed ${dt}`);
  } finally {
    await new Promise((r) => setTimeout(r, 400)); // let the server's in-flight drip timer settle
    await s.stop();
  }
});

Deno.test("failure conditions: DNS failure, no answers, refused connection give generic categories", async () => {
  const s = start(() => new Response(PAGE, { headers: HTML }));
  try {
    const bad: Hooks = { ...prodHooks, resolve: () => Promise.reject(new Error("NXDOMAIN 1.2.3.4")) };
    try {
      await pinnedGet("http://nx.test/", bad);
    } catch (e) {
      strictEqual((e as FetchFail).category, "network");
      strictEqual(/1\.2\.3\.4|NXDOMAIN/.test((e as Error).message), false, "no network detail leaks");
    }
    await expectFail(pinnedGet("http://empty.test/", hooks(s, () => []).h), "network");
    const refused: Hooks = { resolve: () => Promise.resolve(["8.8.8.8"]), dial: () => Deno.connect({ hostname: "127.0.0.1", port: 1 }), startTls: prodHooks.startTls };
    await expectFail(pinnedGet("http://refused.test/", refused), "network");
  } finally {
    await s.stop();
  }
});

Deno.test("production hooks: real Deno.connect to a literal loopback is refused by the validator before dialing", async () => {
  await expectFail(pinnedGet("http://127.0.0.1/"), "prohibited");
});
