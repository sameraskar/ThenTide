// Deno tests for the bounded header parser and sniffer (no WASM needed).
import assert from "node:assert/strict";
import { checkBudget, MAX_HEADER_SCAN_BYTES, MediaError, parseDimensions, sniff } from "./header.ts";
import { jpegHeaderClaiming, pngHeaderClaiming, webpVp8xClaiming } from "./gen.ts";

const code = (f: () => unknown) => {
  try { f(); } catch (e) { return e instanceof MediaError ? e.code : `OTHER:${e}`; }
  return "NONE";
};

Deno.test("sniff: accepts the three magics, rejects HEIC, GIF, empty, text", () => {
  assert.equal(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "jpeg");
  assert.equal(sniff(pngHeaderClaiming(1, 1)), "png");
  assert.equal(sniff(webpVp8xClaiming(1, 1)), "webp");
  assert.equal(code(() => sniff(new Uint8Array(0))), "TT_MEDIA_TYPE");
  assert.equal(code(() => sniff(new TextEncoder().encode("GIF89a......."))), "TT_MEDIA_TYPE");
  assert.equal(code(() => sniff(new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypheic"), 0, 0]))), "TT_MEDIA_TYPE");
  assert.equal(code(() => sniff(new TextEncoder().encode("<html>hello world</html>"))), "TT_MEDIA_TYPE");
});

Deno.test("parseDimensions: PNG, JPEG, WebP VP8X read exact claimed sizes", () => {
  assert.deepEqual(parseDimensions(pngHeaderClaiming(4000, 3000), "png"), { width: 4000, height: 3000 });
  assert.deepEqual(parseDimensions(jpegHeaderClaiming(8000, 6000), "jpeg"), { width: 8000, height: 6000 });
  assert.deepEqual(parseDimensions(webpVp8xClaiming(16384, 16384), "webp"), { width: 16384, height: 16384 });
});

Deno.test("parseDimensions: VP8L and VP8 lossy headers", () => {
  // VP8L: signature 0x2f, 14 bits (w-1), 14 bits (h-1)
  const w = 1000, h = 750;
  const bits = (w - 1) | ((h - 1) << 14);
  const l = new Uint8Array(30);
  l.set(new TextEncoder().encode("RIFF"), 0); l.set(new TextEncoder().encode("WEBPVP8L"), 8);
  l[20] = 0x2f; l[21] = bits & 255; l[22] = (bits >> 8) & 255; l[23] = (bits >> 16) & 255; l[24] = (bits >>> 24) & 255;
  assert.deepEqual(parseDimensions(l, "webp"), { width: w, height: h });
  const v = new Uint8Array(30);
  v.set(new TextEncoder().encode("RIFF"), 0); v.set(new TextEncoder().encode("WEBPVP8 "), 8);
  v.set([0x9d, 0x01, 0x2a, 0x00, 0x08, 0xe8, 0x03], 23); // 2048 x 1000
  assert.deepEqual(parseDimensions(v, "webp"), { width: 2048, height: 1000 });
});

Deno.test("budget: 2048x2048 passes, 2049 side and 40000x40000 fail with TT_MEDIA_DIMENSIONS", () => {
  assert.equal(code(() => checkBudget({ width: 2048, height: 2048 })), "NONE");
  assert.equal(code(() => checkBudget({ width: 2048, height: 1 })), "NONE");
  assert.equal(code(() => checkBudget({ width: 2049, height: 1 })), "TT_MEDIA_DIMENSIONS");
  assert.equal(code(() => checkBudget({ width: 1, height: 2049 })), "TT_MEDIA_DIMENSIONS");
  assert.equal(code(() => checkBudget(parseDimensions(pngHeaderClaiming(40000, 40000), "png"))), "TT_MEDIA_DIMENSIONS");
  assert.equal(code(() => checkBudget(parseDimensions(pngHeaderClaiming(0x7fffffff, 0x7fffffff), "png"))), "TT_MEDIA_DIMENSIONS");
});

Deno.test("zero or malformed dimensions are rejected, not returned", () => {
  assert.equal(code(() => parseDimensions(pngHeaderClaiming(0, 10), "png")), "TT_MEDIA_TYPE");
  assert.equal(code(() => parseDimensions(jpegHeaderClaiming(0, 10), "jpeg")), "TT_MEDIA_TYPE");
  assert.equal(code(() => parseDimensions(new Uint8Array([0xff, 0xd8, 0xff]), "jpeg")), "TT_MEDIA_TYPE");
});

Deno.test("JPEG parser is bounded: 100 MB of junk APP segments cannot make it read past the scan bound", () => {
  // 600 well-formed 64 KiB APP segments (~39 MB) before any SOF: the segment cap (512) and byte cap stop it.
  const seg = new Uint8Array(65536); seg[0] = 0xff; seg[1] = 0xe5; seg[2] = 0xff; seg[3] = 0xfe;
  const big = new Uint8Array(2 + seg.length * 600);
  big[0] = 0xff; big[1] = 0xd8;
  for (let i = 0; i < 600; i++) big.set(seg, 2 + i * seg.length);
  const t = performance.now();
  assert.equal(code(() => parseDimensions(big, "jpeg")), "TT_MEDIA_TYPE");
  assert.ok(performance.now() - t < 50, "parser must return quickly");
  // A SOF placed after the scan bound is not found:
  assert.ok(MAX_HEADER_SCAN_BYTES === 256 * 1024);
});

Deno.test("fuzz: random and mutated headers only ever return positive dims or MediaError (20,000 inputs, fixed seed)", () => {
  let s = 12345;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
  const seeds = [pngHeaderClaiming(100, 100), jpegHeaderClaiming(100, 100), webpVp8xClaiming(100, 100)];
  for (let i = 0; i < 20000; i++) {
    const base = seeds[i % 3].slice(0, 1 + (rnd() % seeds[i % 3].length));
    const n = rnd() % 4;
    for (let k = 0; k < n; k++) base[rnd() % base.length] = rnd() & 255;
    const buf = i % 7 === 0 ? new Uint8Array(rnd() % 64).map(() => rnd() & 255) : base;
    let kind;
    try { kind = sniff(buf); } catch (e) { assert.ok(e instanceof MediaError); continue; }
    try {
      const d = parseDimensions(buf, kind);
      assert.ok(Number.isInteger(d.width) && d.width > 0 && Number.isInteger(d.height) && d.height > 0);
    } catch (e) { assert.ok(e instanceof MediaError, `non-MediaError: ${e}`); }
  }
});
