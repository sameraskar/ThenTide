// Deno functional tests with the REAL pinned WASM codecs (no mocks). Images are generated in memory.
import assert from "node:assert/strict";
import {
  encodeFixture, GPS_CANARY, injectJpegExif, injectPngMetadata, injectWebpMetadata, jpegHeaderClaiming,
  pngHeaderClaiming, synthPhoto, synthScreenshot, webpVp8xClaiming,
} from "./gen.ts";
import { MediaError, parseDimensions, sniff } from "./header.ts";
import { findMetadata } from "./metadata.ts";
import { loadCodecs, processImage, stats } from "./pipeline.ts";
import { sanitize } from "./sanitize.ts";

const code = async (f: () => Promise<unknown>) => {
  try { await f(); } catch (e) { return e instanceof MediaError ? e.code : `OTHER:${e}`; }
  return "NONE";
};
const text = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

Deno.test("JPEG 2048x2048 with EXIF+GPS+XMP: re-encode strips all metadata, keeps size limits", async () => {
  const src = injectJpegExif(await encodeFixture("jpeg", synthPhoto(2048, 2048, 1, 40), 80));
  assert.ok(findMetadata(src, "jpeg").length > 0, "fixture must really carry metadata");
  assert.ok(text(src).includes(GPS_CANARY));
  const r = await processImage(src, { declaredMime: "image/jpeg" });
  assert.deepEqual(findMetadata(r.output.bytes, "jpeg"), []);
  assert.ok(!text(r.output.bytes).includes("GPS") && !text(r.output.bytes).includes("Exif"));
  assert.ok(r.output.bytes.byteLength <= 3 * 1024 * 1024);
  assert.equal(Math.max(r.output.width, r.output.height) <= 2048, true);
  const re = await (await loadCodecs()).decode("jpeg", r.output.bytes);
  assert.equal(re.width, 2048);
});

Deno.test("PNG with eXIf/tEXt/iTXt and WebP with EXIF/XMP: output has none", async () => {
  const png = injectPngMetadata(await encodeFixture("png", synthScreenshot(800, 600), 0));
  assert.ok(findMetadata(png, "png").length > 0);
  const rp = await processImage(png, { declaredMime: "image/png" });
  assert.deepEqual(findMetadata(rp.output.bytes, "png"), []);
  const web = injectWebpMetadata(await encodeFixture("webp", synthPhoto(640, 480, 2, 20), 80), 640, 480);
  assert.ok(findMetadata(web, "webp").length > 0);
  const rw = await processImage(web, { declaredMime: "image/webp" });
  assert.deepEqual(findMetadata(rw.output.bytes, "webp"), []);
});

Deno.test("header rejection happens BEFORE any decode (bomb-style headers, over-side images)", async () => {
  const before = stats.decodes;
  for (
    const [b, c] of [
      [pngHeaderClaiming(40000, 40000), "TT_MEDIA_DIMENSIONS"],
      [jpegHeaderClaiming(65535, 65535), "TT_MEDIA_DIMENSIONS"],
      [webpVp8xClaiming(16384, 16384), "TT_MEDIA_DIMENSIONS"],
      [jpegHeaderClaiming(2049, 100), "TT_MEDIA_DIMENSIONS"],
    ] as const
  ) assert.equal(await code(() => processImage(b)), c);
  assert.equal(stats.decodes, before, "no decoder call may happen for these inputs");
});

Deno.test("type failures: wrong declared MIME, HEIC, GIF, zero byte, text, PNG-magic polyglot", async () => {
  const jpeg = await encodeFixture("jpeg", synthPhoto(64, 64, 3, 10), 80);
  const before = stats.decodes;
  assert.equal(await code(() => processImage(jpeg, { declaredMime: "image/png" })), "TT_MEDIA_TYPE");
  assert.equal(await code(() => processImage(new Uint8Array(0))), "TT_MEDIA_TYPE");
  assert.equal(await code(() => processImage(new TextEncoder().encode("GIF89a\x01\x00\x01\x00"))), "TT_MEDIA_TYPE");
  assert.equal(await code(() => processImage(new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypheic"), 0, 0, 0, 0]))), "TT_MEDIA_TYPE");
  assert.equal(await code(() => processImage(new TextEncoder().encode("<svg><script>1</script></svg>"))), "TT_MEDIA_TYPE");
  const pg = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new TextEncoder().encode("<script>x</script>")]);
  assert.equal(await code(() => processImage(pg, { declaredMime: "image/png" })), "TT_MEDIA_TYPE");
  assert.equal(stats.decodes, before);
});

Deno.test("truncated and corrupt PNG/WebP are rejected as TT_MEDIA_TYPE (decoder error)", async () => {
  const png = await encodeFixture("png", synthPhoto(300, 300, 4, 20), 0);
  assert.equal(await code(() => processImage(png.subarray(0, png.length >> 1))), "TT_MEDIA_TYPE");
  const web = await encodeFixture("webp", synthPhoto(300, 300, 4, 20), 80);
  assert.equal(await code(() => processImage(web.subarray(0, web.length >> 1))), "TT_MEDIA_TYPE");
  const jpeg = await encodeFixture("jpeg", synthPhoto(300, 300, 4, 20), 80);
  assert.equal(await code(() => processImage(jpeg.subarray(0, 200))), "TT_MEDIA_TYPE");
});

Deno.test("polyglot: valid JPEG + ZIP/HTML trailer is accepted only because re-encode drops the trailer", async () => {
  const jpeg = await encodeFixture("jpeg", synthPhoto(320, 240, 5, 10), 80);
  const poly = new Uint8Array([...jpeg, ...new TextEncoder().encode("PK\x03\x04<script>TT-POLYGLOT-TRAILER</script>")]);
  const r = await processImage(poly, { declaredMime: "image/jpeg" });
  assert.ok(!text(r.output.bytes).includes("TT-POLYGLOT-TRAILER"));
  assert.ok(!text(r.output.bytes).includes("PK\x03\x04"));
  // structural sanitizer drops it too
  const s = sanitize(poly, "jpeg");
  assert.ok(!text(s).includes("TT-POLYGLOT-TRAILER"));
});

Deno.test("policy resize (benchmark alternative only): 3000x2000 -> longest side 2048", async () => {
  const big = await encodeFixture("jpeg", synthPhoto(3000, 2000, 6, 10), 80);
  assert.equal(await code(() => processImage(big, { maxInputBytes: Infinity })), "TT_MEDIA_DIMENSIONS");
  const r = await processImage(big, { maxInputBytes: Infinity, policy: "resize" });
  assert.deepEqual([r.output.width, r.output.height], [2048, 1365]);
});

Deno.test("quality loop: lowers quality until the output fits, fails with TT_MEDIA_SIZE if it never can", async () => {
  const src = await encodeFixture("jpeg", synthPhoto(1024, 1024, 7, 60), 90);
  const r = await processImage(src, { maxOutputBytes: 300_000 });
  assert.ok(r.encodeAttempts > 1 && r.quality! < 85 && r.output.bytes.length <= 300_000);
  assert.equal(await code(() => processImage(src, { maxOutputBytes: 1000 })), "TT_MEDIA_SIZE");
  // PNG has no quality knob: over the cap is a hard failure
  const png = await encodeFixture("png", synthPhoto(512, 512, 8, 60), 0);
  assert.equal(await code(() => processImage(png, { maxOutputBytes: 1000 })), "TT_MEDIA_SIZE");
});

Deno.test("structural sanitizer (OD11 alternative): pixels identical, metadata gone, still decodes", async () => {
  const codecs = await loadCodecs();
  const cases: [string, Uint8Array][] = [
    ["jpeg", injectJpegExif(await encodeFixture("jpeg", synthPhoto(400, 300, 9, 20), 80))],
    ["png", injectPngMetadata(await encodeFixture("png", synthScreenshot(400, 300), 0))],
    ["webp", injectWebpMetadata(await encodeFixture("webp", synthPhoto(400, 300, 9, 20), 80), 400, 300)],
  ];
  for (const [k, src] of cases) {
    const kind = k as "jpeg" | "png" | "webp";
    const clean = sanitize(src, kind);
    assert.deepEqual(findMetadata(clean, kind), [], k);
    const a = await codecs.decode(kind, src), b = await codecs.decode(kind, clean);
    assert.deepEqual([a.width, a.height], [b.width, b.height]);
    assert.ok(a.data.every((v, i) => v === b.data[i]), `${k} pixels must be unchanged`);
    assert.equal(sniff(clean), kind);
    parseDimensions(clean, kind);
  }
  // malformed structure is rejected
  assert.throws(() => sanitize(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1, 2]), "jpeg"), MediaError);
});

Deno.test("EXIF orientation: default jsquash decode ignores it (re-encode would lose rotation)", async () => {
  // JPEG 64x32 with Orientation=6 (rotate 90 CW). A browser shows 32x64.
  const jpeg = await encodeFixture("jpeg", synthPhoto(64, 32, 10, 10), 85);
  const tiff = new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0]);
  const payload = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]);
  const len = payload.length + 2;
  const withOri = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...payload, ...jpeg.subarray(2)]);
  const r = await processImage(withOri);
  assert.deepEqual([r.output.width, r.output.height], [64, 32], "orientation tag is dropped without rotating pixels");
  console.log("ORIENTATION: output", r.output.width, "x", r.output.height, "(browser would display 32 x 64)");
});
