// Spike S3: byte sniffer and bounded header dimension parser (no decoding).
// Throwaway spike code. Production target: supabase/functions/_shared/image/ (task 11.2).

export type ImageKind = "jpeg" | "png" | "webp";

export type MediaCode =
  | "TT_MEDIA_TYPE"
  | "TT_MEDIA_SIZE"
  | "TT_MEDIA_DIMENSIONS"
  | "TT_MEDIA_UNAVAILABLE";

export class MediaError extends Error {
  constructor(public code: MediaCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = "MediaError";
  }
}

export const MIME_BY_KIND: Record<ImageKind, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

/** Maximum bytes the header parser will ever inspect (bounded work, whatever the file size). */
export const MAX_HEADER_SCAN_BYTES = 256 * 1024;
const MAX_JPEG_SEGMENTS = 512;

function ascii(b: Uint8Array, off: number, s: string): boolean {
  if (off + s.length > b.length) return false;
  for (let i = 0; i < s.length; i++) if (b[off + i] !== s.charCodeAt(i)) return false;
  return true;
}

/** Sniff the real type from the first bytes. Anything but JPEG, PNG, WebP is TT_MEDIA_TYPE. */
export function sniff(b: Uint8Array): ImageKind {
  if (b.length === 0) throw new MediaError("TT_MEDIA_TYPE", "empty file");
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (
    b.length >= 8 && b[0] === 0x89 && ascii(b, 1, "PNG") && b[4] === 0x0d && b[5] === 0x0a &&
    b[6] === 0x1a && b[7] === 0x0a
  ) return "png";
  if (b.length >= 12 && ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "webp";
  // Named rejections are only for clearer error text; the code is the same.
  if (ascii(b, 0, "GIF8")) throw new MediaError("TT_MEDIA_TYPE", "GIF is not allowed");
  if (b.length >= 12 && ascii(b, 4, "ftyp")) {
    throw new MediaError("TT_MEDIA_TYPE", "ISO-BMFF (HEIC/HEIF/AVIF) is not allowed");
  }
  throw new MediaError("TT_MEDIA_TYPE", "unrecognized file signature");
}

export interface Dimensions {
  width: number;
  height: number;
}

const u16be = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const u32be = (b: Uint8Array, o: number) => ((b[o] * 0x1000000) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]));
const u24le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);

function jpegDims(b: Uint8Array): Dimensions {
  const end = Math.min(b.length, MAX_HEADER_SCAN_BYTES);
  let p = 2; // after SOI
  for (let seg = 0; seg < MAX_JPEG_SEGMENTS; seg++) {
    // find next marker
    while (p < end && b[p] !== 0xff) p++;
    while (p < end && b[p] === 0xff) p++; // fill bytes
    if (p >= end) break;
    const m = b[p++];
    if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) continue; // no length
    if (m === 0xd9 || m === 0xda) {
      throw new MediaError("TT_MEDIA_TYPE", "JPEG has no frame header before scan data");
    }
    if (p + 2 > end) break;
    const len = u16be(b, p);
    if (len < 2) throw new MediaError("TT_MEDIA_TYPE", "JPEG segment length invalid");
    const isSof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
    if (isSof) {
      if (len < 8 || p + 7 > end) throw new MediaError("TT_MEDIA_TYPE", "JPEG SOF truncated");
      const height = u16be(b, p + 3);
      const width = u16be(b, p + 5);
      if (width === 0 || height === 0) {
        throw new MediaError("TT_MEDIA_TYPE", "JPEG zero dimension (DNL not supported)");
      }
      return { width, height };
    }
    p += len;
  }
  throw new MediaError("TT_MEDIA_TYPE", "JPEG frame header not found within scan bound");
}

function pngDims(b: Uint8Array): Dimensions {
  if (b.length < 33 || u32be(b, 8) !== 13 || !ascii(b, 12, "IHDR")) {
    throw new MediaError("TT_MEDIA_TYPE", "PNG IHDR missing or not first");
  }
  const width = u32be(b, 16);
  const height = u32be(b, 20);
  if (width === 0 || height === 0 || width > 0x7fffffff || height > 0x7fffffff) {
    throw new MediaError("TT_MEDIA_TYPE", "PNG dimensions invalid");
  }
  return { width, height };
}

function webpDims(b: Uint8Array): Dimensions {
  if (b.length < 30) throw new MediaError("TT_MEDIA_TYPE", "WebP too short");
  if (ascii(b, 12, "VP8X")) {
    const flags = b[20];
    if (flags & 0x02) throw new MediaError("TT_MEDIA_TYPE", "animated WebP is not allowed");
    return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  }
  if (ascii(b, 12, "VP8L")) {
    if (b[20] !== 0x2f) throw new MediaError("TT_MEDIA_TYPE", "VP8L signature missing");
    const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] * 0x1000000)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (ascii(b, 12, "VP8 ")) {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) {
      throw new MediaError("TT_MEDIA_TYPE", "VP8 start code missing");
    }
    const width = (b[26] | (b[27] << 8)) & 0x3fff;
    const height = (b[28] | (b[29] << 8)) & 0x3fff;
    if (width === 0 || height === 0) throw new MediaError("TT_MEDIA_TYPE", "VP8 zero dimension");
    return { width, height };
  }
  throw new MediaError("TT_MEDIA_TYPE", "WebP first chunk is not VP8, VP8L or VP8X");
}

/** Parse width and height from the header only. Reads at most MAX_HEADER_SCAN_BYTES. */
export function parseDimensions(b: Uint8Array, kind: ImageKind): Dimensions {
  switch (kind) {
    case "jpeg":
      return jpegDims(b);
    case "png":
      return pngDims(b);
    case "webp":
      return webpDims(b);
  }
}

export const MAX_SIDE = 2048;
export const MAX_PIXELS = 2048 * 2048;

/** Req 4.21 / design step 4. Uses multiplication on doubles; inputs are at most 2^31 so exact. */
export function checkBudget(d: Dimensions, maxSide = MAX_SIDE, maxPixels = MAX_PIXELS): void {
  if (Math.max(d.width, d.height) > maxSide || d.width * d.height > maxPixels) {
    throw new MediaError(
      "TT_MEDIA_DIMENSIONS",
      `${d.width}x${d.height} exceeds longest side ${maxSide} or ${maxPixels} pixels`,
    );
  }
}
