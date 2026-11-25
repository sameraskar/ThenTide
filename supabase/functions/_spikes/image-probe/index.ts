// Spike S3 probe: Edge image decoding feasibility. THROWAWAY. Not deployed anywhere.
// Run locally:   deno run -A index.ts            (PORT env, default 8787)
// Local Edge Runtime (needs Docker, see docs/spikes/s3-ci-job.yml): copy this folder to
//   supabase/functions/image-probe and run `supabase functions serve image-probe --no-verify-jwt`.
//
//   GET  /            capability report: Deno version, WebAssembly, SIMD, codec init, memory/CPU APIs
//   GET  /selftest?size=2048&profile=default|fast
//                     generates one synthetic photo per format, runs the full pipeline, returns
//                     per-format CPU / wall / memory so the limits comparison can be done in situ
//   POST /process?mime=image/jpeg   body = image bytes -> pipeline result (no bytes returned)
//
// No secrets, no database, no Storage access. The hosted-project deployment is an OWNER GATE.
import { MediaError } from "./header.ts";
import { findMetadata } from "./metadata.ts";
import { loadCodecs, processImage } from "./pipeline.ts";
import { encodeFixture, injectJpegExif, synthPhoto } from "./gen.ts";
import { cpuDelta, cpuNow, currentRssMiB, peakMemoryMiB } from "./measure.ts";

const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o, null, 1), { status, headers: { "content-type": "application/json" } });

async function capabilities() {
  const simd = await (async () => {
    try {
      // minimal module with an i8x16.splat/extract; validate() returns false if SIMD is unsupported
      return WebAssembly.validate(
        new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]),
      );
    } catch { return false; }
  })();
  let codecs = "ok";
  const c0 = cpuNow(), t0 = performance.now();
  try { await loadCodecs(); } catch (e) { codecs = `FAILED: ${String(e).slice(0, 200)}`; }
  return {
    runtime: { deno: Deno.version.deno, v8: Deno.version.v8, os: Deno.build.os, arch: Deno.build.arch },
    webAssembly: typeof WebAssembly, simd,
    apis: { memoryUsage: typeof Deno.memoryUsage, cpuUsage: typeof (Deno as unknown as { cpuUsage?: unknown }).cpuUsage, dlopen: typeof Deno.dlopen },
    codecLoad: { status: codecs, wallMs: performance.now() - t0, cpu: cpuDelta(c0, cpuNow()) },
    rssMiB: currentRssMiB(),
  };
}

async function selftest(size: number) {
  const out: Record<string, unknown> = {};
  const img = synthPhoto(size, size, 1, 30);
  for (const kind of ["jpeg", "png", "webp"] as const) {
    try {
      const src = kind === "jpeg"
        ? injectJpegExif(await encodeFixture(kind, img, 80))
        : await encodeFixture(kind, img, 80);
      if (src.byteLength > 3 * 1024 * 1024) { out[kind] = { skipped: `fixture ${src.byteLength} bytes exceeds 3 MB` }; continue; }
      const c0 = cpuNow(), t0 = performance.now();
      const r = await processImage(src, { declaredMime: `image/${kind}` });
      const wall = performance.now() - t0;
      const cpu = cpuDelta(c0, cpuNow());
      out[kind] = {
        inBytes: src.byteLength, outBytes: r.output.bytes.byteLength, dims: [r.output.width, r.output.height],
        quality: r.quality, attempts: r.encodeAttempts, wallMs: Math.round(wall), cpu,
        metadataLeft: findMetadata(r.output.bytes, kind), stageMs: r.stageMs,
        rssMiB: currentRssMiB(), peak: peakMemoryMiB(),
      };
    } catch (e) {
      out[kind] = { error: e instanceof MediaError ? e.code : String(e).slice(0, 200) };
    }
  }
  return out;
}

export async function handler(req: Request): Promise<Response> {
  const u = new URL(req.url);
  const path = u.pathname.replace(/^\/image-probe/, "");
  try {
    if (req.method === "GET" && (path === "/" || path === "")) return json(await capabilities());
    if (req.method === "GET" && path === "/selftest") {
      const size = Math.min(2048, Math.max(64, Number(u.searchParams.get("size") ?? "2048")));
      return json(await selftest(size));
    }
    if (req.method === "POST" && path === "/process") {
      const buf = new Uint8Array(await req.arrayBuffer());
      const c0 = cpuNow(), t0 = performance.now();
      const r = await processImage(buf, { declaredMime: u.searchParams.get("mime") ?? undefined });
      return json({
        kind: r.kind, input: r.input, outBytes: r.output.bytes.byteLength, outDims: [r.output.width, r.output.height],
        quality: r.quality, attempts: r.encodeAttempts, wallMs: performance.now() - t0, cpu: cpuDelta(c0, cpuNow()),
        stageMs: r.stageMs, metadataLeft: findMetadata(r.output.bytes, r.kind),
      });
    }
    return json({ error: "not_found" }, 404);
  } catch (e) {
    if (e instanceof MediaError) return json({ error: e.code, detail: e.message }, 422);
    return json({ error: "internal", detail: String(e).slice(0, 200) }, 500);
  }
}

if (import.meta.main) {
  Deno.serve({ port: Number(Deno.env.get("PORT") ?? "8787") }, handler);
}
