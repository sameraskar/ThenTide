// Spike S3: structural sanitizer (design fallback, OD11). Rewrites the container without
// re-encoding pixels: keeps only the chunks needed to render, validates every length, and drops
// anything after the end-of-image marker. Used here only to BENCHMARK the fallback.
import { type ImageKind, MediaError } from "./header.ts";

const bad = (m: string) => new MediaError("TT_MEDIA_TYPE", `structure: ${m}`);

export function sanitizeJpeg(b: Uint8Array): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  const chunks: Uint8Array[] = [];
  let p = 2;
  let sawSof = false, sawSos = false;
  const push = (from: number, to: number) => chunks.push(b.subarray(from, to));
  let start = -1; // start of a run of kept bytes
  const flush = (end: number) => { if (start >= 0) { push(start, end); start = -1; } };
  while (p < b.length) {
    if (b[p] !== 0xff) throw bad("expected marker");
    let q = p + 1;
    while (q < b.length && b[q] === 0xff) q++;
    if (q >= b.length) throw bad("truncated marker");
    const m = b[q];
    const segStart = q - 1;
    if (m === 0xd9) { // EOI
      if (!sawSos) throw bad("EOI before scan");
      flush(segStart);
      push(segStart, q + 1);
      return concat([new Uint8Array(out), ...chunks]);
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8) || m === 0x00) throw bad("unexpected standalone marker");
    if (q + 2 >= b.length) throw bad("truncated segment");
    const len = (b[q + 1] << 8) | b[q + 2];
    const end = q + 1 + len;
    if (len < 2 || end > b.length) throw bad("segment length out of range");
    const drop = (m >= 0xe0 && m <= 0xef) || m === 0xfe; // APPn, COM
    if (!drop) { if (start < 0) start = segStart; } else flush(segStart);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) sawSof = true;
    p = end;
    if (m === 0xda) { // SOS: skip entropy-coded data up to the next real marker
      if (!sawSof) throw bad("scan before frame header");
      sawSos = true;
      while (p + 1 < b.length) {
        if (b[p] === 0xff && b[p + 1] !== 0x00 && !(b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7)) break;
        p++;
      }
    }
  }
  throw bad("missing EOI");
}

export function sanitizePng(b: Uint8Array): Uint8Array {
  const keep = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let p = 8;
  while (p + 12 <= b.length) {
    const len = (b[p] * 0x1000000) + ((b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]);
    if (len > 0x7fffffff || p + 12 + len > b.length) throw bad("chunk length out of range");
    const t = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    if (keep.has(t)) parts.push(b.subarray(p, p + 12 + len));
    p += 12 + len;
    if (t === "IEND") return concat(parts);
  }
  throw bad("missing IEND");
}

export function sanitizeWebp(b: Uint8Array): Uint8Array {
  const le32 = (o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] * 0x1000000)) >>> 0;
  const riffEnd = 8 + le32(4);
  if (riffEnd > b.length || riffEnd < 20) throw bad("RIFF size out of range");
  const keep = new Set(["VP8 ", "VP8L", "ALPH"]);
  const parts: Uint8Array[] = [];
  let p = 12;
  let vp8x: Uint8Array | undefined;
  while (p + 8 <= riffEnd) {
    const t = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
    const len = le32(p + 4);
    const end = p + 8 + len + (len & 1);
    if (end > riffEnd + 1) throw bad("chunk length out of range");
    if (t === "VP8X") {
      vp8x = b.slice(p, p + 18);
      vp8x[8] &= 0x10; // keep only the alpha flag
    } else if (keep.has(t)) parts.push(b.subarray(p, Math.min(end, riffEnd)));
    p = end;
  }
  if (parts.length === 0) throw bad("no image chunk");
  const body = concat([new TextEncoder().encode("WEBP"), ...(vp8x ? [vp8x] : []), ...parts]);
  const out = new Uint8Array(8 + body.length);
  out.set(new TextEncoder().encode("RIFF"), 0);
  new DataView(out.buffer).setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
}

export function sanitize(b: Uint8Array, kind: ImageKind): Uint8Array {
  return kind === "jpeg" ? sanitizeJpeg(b) : kind === "png" ? sanitizePng(b) : sanitizeWebp(b);
}

function concat(p: Uint8Array[]): Uint8Array {
  const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let k = 0;
  for (const x of p) { o.set(x, k); k += x.length; }
  return o;
}
