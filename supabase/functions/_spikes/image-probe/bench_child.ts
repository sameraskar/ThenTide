// Spike S3: one measured run of one case in a fresh process (cold isolate-like).
// usage: deno run -A bench_child.ts <dir> <caseId|--baseline>
import { type Case } from "./cases.ts";
import { MediaError, parseDimensions, sniff } from "./header.ts";
import { findMetadata } from "./metadata.ts";
import { loadCodecs, processImage, stats } from "./pipeline.ts";
import { cpuDelta, cpuNow, peakMemoryMiB } from "./measure.ts";
import { synthPhoto } from "./gen.ts";

const [dir, id] = Deno.args;
const peak0 = peakMemoryMiB();

if (id === "--baseline") {
  // runtime + codec import + WASM init for all three formats, no image work
  const c0 = cpuNow(), t0 = performance.now();
  const codecs = await loadCodecs();
  const tiny = synthPhoto(8, 8, 1, 2);
  for (const k of ["jpeg", "png", "webp"] as const) await codecs.decode(k, await codecs.encode(k, tiny, 80));
  const c1 = cpuNow();
  const p = peakMemoryMiB();
  console.log(JSON.stringify({
    id, startupPeakMiB: peak0.mib, peakMiB: p.mib, peakSrc: p.source,
    initWallMs: performance.now() - t0, initCpu: cpuDelta(c0, c1),
  }));
  Deno.exit(0);
}

const manifest: Case[] = JSON.parse(await Deno.readTextFile(`${dir}/manifest.json`));
const c = manifest.find((x) => x.id === id);
if (!c) throw new Error(`unknown case ${id}`);
const bytes = await Deno.readFile(`${dir}/${c.file}`);
const opts = {
  declaredMime: c.declaredMime,
  maxInputBytes: c.opts?.maxInputBytes === null ? Infinity : c.opts?.maxInputBytes,
  policy: c.opts?.policy,
  maxDecodePixels: c.opts?.maxDecodePixels,
  mode: (Deno.env.get("TT_MODE") ?? "reencode") as "reencode" | "validate-sanitize",
};

// init phase: load only the codec for this input kind and warm it with an 8x8 round trip
let initCpu = { nodeMs: 0, osMs: null as number | null }, initWallMs = 0;
try {
  const kind = sniff(bytes);
  const hdr = parseDimensions(bytes, kind);
  void hdr;
  const c0 = cpuNow(), t0 = performance.now();
  const codecs = await loadCodecs();
  const tiny = synthPhoto(8, 8, 1, 2);
  await codecs.decode(kind, await codecs.encode(kind, tiny, 80));
  initWallMs = performance.now() - t0;
  initCpu = cpuDelta(c0, cpuNow());
  stats.decodes = 0; stats.encodes = 0;
} catch { /* header-rejected cases never need the codec; measured below as process cost only */ }

const c1 = cpuNow(), t1 = performance.now();
let outcome = "OK", detail = "";
let res: Awaited<ReturnType<typeof processImage>> | undefined;
try {
  res = await processImage(bytes, opts);
} catch (e) {
  if (e instanceof MediaError) { outcome = e.code; detail = e.message; } else { outcome = "UNCAUGHT"; detail = String(e).slice(0, 200); }
}
const procWallMs = performance.now() - t1;
const procCpu = cpuDelta(c1, cpuNow());
const peak = peakMemoryMiB();

let verify: Record<string, unknown> = {};
if (res) {
  const out = res.output.bytes;
  const metadata = findMetadata(out, res.kind);
  const kind2 = sniff(out);
  const d2 = parseDimensions(out, kind2);
  const trailer = new TextDecoder("latin1").decode(out).includes("TT-POLYGLOT-TRAILER");
  verify = {
    metadata, trailerPresent: trailer, sameKind: kind2 === res.kind,
    dimsMatch: d2.width === res.output.width && d2.height === res.output.height,
    outBytesOk: out.byteLength <= 3 * 1024 * 1024,
    maxSideOk: Math.max(res.output.width, res.output.height) <= 2048,
  };
  if (Deno.args[2]) await Deno.writeFile(Deno.args[2], out);
}

console.log(JSON.stringify({
  id, group: c.group, expect: c.expect, outcome, detail, decodes: stats.decodes, noDecode: !!c.noDecode,
  inputBytes: bytes.byteLength,
  inDims: res ? res.input : undefined,
  outBytes: res?.output.bytes.byteLength, outDims: res ? { w: res.output.width, h: res.output.height } : undefined,
  quality: res?.quality, attempts: res?.encodeAttempts, stageMs: res?.stageMs,
  initWallMs, initCpu, procWallMs, procCpu,
  peakMiB: peak.mib, peakSrc: peak.source, startupPeakMiB: peak0.mib,
  verify,
}));
