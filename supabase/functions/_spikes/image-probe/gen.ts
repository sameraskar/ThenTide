// Spike S3: programmatic synthetic test images. No downloads, no copyrighted content.
// Photo-like: gradient sky/ground, low-frequency texture (sines), random shapes, per-pixel grain.
import type { ImageKind } from "./header.ts";
import { loadCodecs } from "./pipeline.ts";

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s;
  };
}

export function synthPhoto(w: number, h: number, seed = 1, grain = 10): ImageData {
  const d = new Uint8ClampedArray(w * h * 4);
  const r = rng(seed);
  const fx = 6 + (seed % 5), fy = 4 + (seed % 3);
  for (let y = 0; y < h; y++) {
    const ty = y / h;
    const horizon = ty < 0.55;
    for (let x = 0; x < w; x++) {
      const tx = x / w;
      const tex = Math.sin(tx * fx * 6.28 + ty * 3) * 14 + Math.sin(ty * fy * 6.28 - tx * 5) * 11 +
        Math.sin((tx + ty) * 40) * 4;
      const i = (y * w + x) * 4;
      if (horizon) {
        d[i] = 90 + ty * 120 + tex; d[i + 1] = 140 + ty * 80 + tex; d[i + 2] = 215 - ty * 40 + tex;
      } else {
        d[i] = 70 + (ty - 0.55) * 160 + tex * 2; d[i + 1] = 110 - (ty - 0.55) * 60 + tex; d[i + 2] = 50 + tex;
      }
      d[i + 3] = 255;
    }
  }
  // shapes
  const n = 40;
  for (let k = 0; k < n; k++) {
    const cx = r() % w, cy = r() % h, rad = 20 + (r() % Math.max(21, Math.floor(Math.min(w, h) / 10)));
    const cr = r() & 255, cg = r() & 255, cb = r() & 255;
    for (let y = Math.max(0, cy - rad); y < Math.min(h, cy + rad); y++) {
      const dy = y - cy;
      const half = Math.floor(Math.sqrt(Math.max(0, rad * rad - dy * dy)));
      for (let x = Math.max(0, cx - half); x < Math.min(w, cx + half); x++) {
        const i = (y * w + x) * 4;
        d[i] = (d[i] + cr) >> 1; d[i + 1] = (d[i + 1] + cg) >> 1; d[i + 2] = (d[i + 2] + cb) >> 1;
      }
    }
  }
  // grain
  if (grain > 0) {
    const m = grain * 2 + 1;
    for (let i = 0; i < d.length; i += 4) {
      const v = r();
      d[i] += (v % m) - grain;
      d[i + 1] += ((v >>> 8) % m) - grain;
      d[i + 2] += ((v >>> 16) % m) - grain;
    }
  }
  return { data: d, width: w, height: h, colorSpace: "srgb" } as ImageData;
}

/** Screenshot-like: flat regions, sidebar, buttons, text-like blocks, no noise. */
export function synthScreenshot(w: number, h: number): ImageData {
  const d = new Uint8ClampedArray(w * h * 4);
  const fill = (x0: number, y0: number, x1: number, y1: number, c: [number, number, number]) => {
    for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
      for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
        const i = (y * w + x) * 4;
        d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
      }
    }
  };
  fill(0, 0, w, h, [255, 255, 255]);
  fill(0, 0, Math.floor(w * 0.18), h, [238, 240, 244]);
  fill(0, 0, w, 56, [45, 55, 72]);
  const r = rng(7);
  for (let row = 0; row < Math.floor((h - 120) / 28); row++) {
    let x = Math.floor(w * 0.2);
    const y = 90 + row * 28;
    while (x < w - 80) {
      const wlen = 20 + (r() % 90);
      fill(x, y, x + wlen, y + 12, [40, 44, 52]);
      x += wlen + 10;
    }
  }
  for (let k = 0; k < 6; k++) fill(Math.floor(w * 0.2) + k * 140, h - 70, Math.floor(w * 0.2) + k * 140 + 120, h - 30, [66, 133, 244]);
  return { data: d, width: w, height: h, colorSpace: "srgb" } as ImageData;
}

// ---------------------------------------------------------------- metadata injection

export const GPS_CANARY = "TT-GPS-CANARY-51.5007N-0.1246W";
export const MAKE_CANARY = "TT-CANARY-CAMERA-MAKE";

function u16(v: number): number[] { return [v & 255, v >> 8]; }
function u32(v: number): number[] { return [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]; }

/** Little-endian TIFF with IFD0 (ImageDescription, Make, GPSInfo ptr) and a GPS IFD. */
export function buildExifTiff(): Uint8Array {
  const desc = new TextEncoder().encode(GPS_CANARY + "\0");
  const make = new TextEncoder().encode(MAKE_CANARY + "\0");
  const ifd0Off = 8;
  const ifd0Len = 2 + 3 * 12 + 4;
  const descOff = ifd0Off + ifd0Len;
  const makeOff = descOff + desc.length;
  const gpsOff = makeOff + make.length;
  const gpsLen = 2 + 4 * 12 + 4;
  const latOff = gpsOff + gpsLen;
  const lonOff = latOff + 24;
  const ent = (tag: number, type: number, count: number, val: number[]) => [...u16(tag), ...u16(type), ...u32(count), ...val];
  const out: number[] = [0x49, 0x49, 0x2a, 0x00, ...u32(ifd0Off)];
  out.push(...u16(3));
  out.push(...ent(0x010e, 2, desc.length, u32(descOff)));
  out.push(...ent(0x010f, 2, make.length, u32(makeOff)));
  out.push(...ent(0x8825, 4, 1, u32(gpsOff)));
  out.push(...u32(0));
  out.push(...desc, ...make);
  out.push(...u16(4));
  out.push(...ent(1, 2, 2, [0x4e, 0, 0, 0])); // N
  out.push(...ent(2, 5, 3, u32(latOff)));
  out.push(...ent(3, 2, 2, [0x57, 0, 0, 0])); // W
  out.push(...ent(4, 5, 3, u32(lonOff)));
  out.push(...u32(0));
  out.push(...u32(51), ...u32(1), ...u32(30), ...u32(1), ...u32(2520), ...u32(100));
  out.push(...u32(0), ...u32(1), ...u32(7), ...u32(1), ...u32(4464), ...u32(100));
  return new Uint8Array(out);
}

export function injectJpegExif(jpeg: Uint8Array): Uint8Array {
  const tiff = buildExifTiff();
  const payload = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]);
  const len = payload.length + 2;
  const seg = new Uint8Array([0xff, 0xe1, len >> 8, len & 255, ...payload]);
  const xmp = new TextEncoder().encode("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPSLatitude " + GPS_CANARY + "</x:xmpmeta>");
  const xl = xmp.length + 2;
  const xseg = new Uint8Array([0xff, 0xe1, xl >> 8, xl & 255, ...xmp]);
  const out = new Uint8Array(jpeg.length + seg.length + xseg.length);
  out.set(jpeg.subarray(0, 2), 0);
  out.set(seg, 2);
  out.set(xseg, 2 + seg.length);
  out.set(jpeg.subarray(2), 2 + seg.length + xseg.length);
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const be32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const t = new TextEncoder().encode(type);
  const body = new Uint8Array(4 + data.length);
  body.set(t, 0); body.set(data, 4);
  const out = new Uint8Array(8 + data.length + 4);
  out.set(be32(data.length), 0);
  out.set(body, 4);
  out.set(be32(crc32(body)), 8 + data.length);
  return out;
}

/** Insert eXIf, tEXt (GPS canary) and iTXt (XMP) chunks right after IHDR. */
export function injectPngMetadata(png: Uint8Array): Uint8Array {
  const exif = pngChunk("eXIf", buildExifTiff());
  const text = pngChunk("tEXt", new TextEncoder().encode("Comment\0" + GPS_CANARY));
  const xmp = pngChunk("iTXt", new TextEncoder().encode("XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta>GPSLatitude</x:xmpmeta>"));
  const ihdrEnd = 8 + 12 + 13;
  const parts = [png.subarray(0, ihdrEnd), exif, text, xmp, png.subarray(ihdrEnd)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Convert a simple lossy WebP ("VP8 ") to extended format with EXIF and XMP chunks. */
export function injectWebpMetadata(webp: Uint8Array, width: number, height: number): Uint8Array {
  const le32 = (v: number) => u32(v);
  const chunk = (t: string, data: Uint8Array) => {
    const pad = data.length & 1 ? 1 : 0;
    const o = new Uint8Array(8 + data.length + pad);
    o.set(new TextEncoder().encode(t), 0);
    o.set(le32(data.length), 4);
    o.set(data, 8);
    return o;
  };
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x08 | 0x04; // EXIF + XMP flags
  vp8x.set([(width - 1) & 255, ((width - 1) >> 8) & 255, ((width - 1) >> 16) & 255], 4);
  vp8x.set([(height - 1) & 255, ((height - 1) >> 8) & 255, ((height - 1) >> 16) & 255], 7);
  const image = webp.subarray(12);
  const exif = chunk("EXIF", buildExifTiff());
  const xmp = chunk("XMP ", new TextEncoder().encode("<x:xmpmeta>GPSLatitude " + GPS_CANARY + "</x:xmpmeta>"));
  const body = [new TextEncoder().encode("WEBP"), chunk("VP8X", vp8x), image, exif, xmp];
  const total = body.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(8 + total);
  out.set(new TextEncoder().encode("RIFF"), 0);
  out.set(le32(total), 4);
  let o = 8;
  for (const p of body) { out.set(p, o); o += p.length; }
  return out;
}

// ---------------------------------------------------------------- encoders for fixtures

export async function encodeFixture(kind: ImageKind, img: ImageData, quality: number): Promise<Uint8Array> {
  return await (await loadCodecs()).encode(kind, img, quality);
}

// ---------------------------------------------------------------- crafted headers (bombs)

export function pngHeaderClaiming(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array([...be32(width), ...be32(height), 8, 2, 0, 0, 0]);
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parts = [sig, pngChunk("IHDR", ihdr), pngChunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function jpegHeaderClaiming(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0x00, ...new Array(64).fill(8),
    0xff, 0xc0, 0x00, 0x0b, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0,
    0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 63, 0, 0xff, 0xd9,
  ]);
}

export function webpVp8xClaiming(width: number, height: number): Uint8Array {
  const out = new Uint8Array(30);
  out.set(new TextEncoder().encode("RIFF"), 0);
  out.set(u32(22), 4);
  out.set(new TextEncoder().encode("WEBPVP8X"), 8);
  out.set(u32(10), 16);
  out.set([(width - 1) & 255, ((width - 1) >> 8) & 255, ((width - 1) >> 16) & 255], 24);
  out.set([(height - 1) & 255, ((height - 1) >> 8) & 255, ((height - 1) >> 16) & 255], 27);
  return out;
}
