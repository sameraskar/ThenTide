// Bounded header dimension parser and pixel budget check (Task 11.2, Req 4.8, 4.21)
import { type Dimensions, type ImageKind, MediaError } from './types.ts';

export const MAX_HEADER_SCAN_BYTES = 256 * 1024;
export const MAX_SIDE = 2048;
export const MAX_PIXELS = 2048 * 2048; // 4,194,304

function u8(b: Uint8Array, o: number): number {
  if (o < 0 || o >= b.length) {
    throw new MediaError('TT_MEDIA_TYPE', 'unexpected end of stream');
  }
  const v = b[o];
  if (v === undefined) {
    throw new MediaError('TT_MEDIA_TYPE', 'unexpected end of stream');
  }
  return v;
}

function u16be(b: Uint8Array, o: number): number {
  if (o < 0 || o + 2 > b.length) {
    throw new MediaError('TT_MEDIA_TYPE', 'unexpected end of stream');
  }
  const b0 = b[o];
  const b1 = b[o + 1];
  if (b0 === undefined || b1 === undefined) {
    throw new MediaError('TT_MEDIA_TYPE', 'unexpected end of stream');
  }
  return (b0 << 8) | b1;
}

function u16le(b: Uint8Array, o: number): number {
  if (o < 0 || o + 2 > b.length) {
    throw new MediaError('TT_MEDIA_TYPE', 'unexpected end of stream');
  }
  const b0 = b[o];
  const b1 = b[o + 1];
  if (b0 === undefined || b1 === undefined) {
    throw new MediaError('TT_MEDIA_TYPE', 'unexpected end of stream');
  }
  return b0 | (b1 << 8);
}

function u32be(b: Uint8Array, o: number): number {
  if (o < 0 || o + 4 > b.length) {
    throw new MediaError('TT_MEDIA_TYPE', 'unexpected end of stream');
  }
  const b0 = b[o];
  const b1 = b[o + 1];
  const b2 = b[o + 2];
  const b3 = b[o + 3];
  if (b0 === undefined || b1 === undefined || b2 === undefined || b3 === undefined) {
    throw new MediaError('TT_MEDIA_TYPE', 'unexpected end of stream');
  }
  return (((b0 * 0x1000000) + ((b1 << 16) | (b2 << 8) | b3)) >>> 0);
}

function u32le(b: Uint8Array, o: number): number {
  if (o < 0 || o + 4 > b.length) {
    throw new MediaError('TT_MEDIA_TYPE', 'unexpected end of stream');
  }
  const b0 = b[o];
  const b1 = b[o + 1];
  const b2 = b[o + 2];
  const b3 = b[o + 3];
  if (b0 === undefined || b1 === undefined || b2 === undefined || b3 === undefined) {
    throw new MediaError('TT_MEDIA_TYPE', 'unexpected end of stream');
  }
  return ((b0 | (b1 << 8) | (b2 << 16) | (b3 * 0x1000000)) >>> 0);
}

function u24le(b: Uint8Array, o: number): number {
  if (o < 0 || o + 3 > b.length) {
    throw new MediaError('TT_MEDIA_TYPE', 'unexpected end of stream');
  }
  const b0 = b[o];
  const b1 = b[o + 1];
  const b2 = b[o + 2];
  if (b0 === undefined || b1 === undefined || b2 === undefined) {
    throw new MediaError('TT_MEDIA_TYPE', 'unexpected end of stream');
  }
  return b0 | (b1 << 8) | (b2 << 16);
}

function ascii(b: Uint8Array, off: number, s: string): boolean {
  if (off < 0 || off + s.length > b.length) return false;
  for (let i = 0; i < s.length; i++) {
    const byte = b[off + i];
    if (byte === undefined || byte !== s.charCodeAt(i)) return false;
  }
  return true;
}

function jpegDims(b: Uint8Array): Dimensions {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) {
    throw new MediaError('TT_MEDIA_TYPE', 'invalid JPEG header');
  }
  const end = Math.min(b.length, MAX_HEADER_SCAN_BYTES);
  let p = 2; // after SOI (FF D8)
  const maxSegments = 512;

  for (let seg = 0; seg < maxSegments; seg++) {
    while (p < end && b[p] !== 0xff) p++;
    while (p < end && b[p] === 0xff) p++;
    if (p >= end) break;

    const m = b[p];
    if (m === undefined) break;
    p++;

    if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) continue;
    if (m === 0xd9 || m === 0xda) {
      throw new MediaError('TT_MEDIA_TYPE', 'JPEG has no frame header before scan data');
    }
    if (p + 2 > end) break;

    const len = u16be(b, p);
    if (len < 2) throw new MediaError('TT_MEDIA_TYPE', 'JPEG segment length invalid');

    const isSof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
    if (isSof) {
      if (len < 8 || p + 7 > end) throw new MediaError('TT_MEDIA_TYPE', 'JPEG SOF segment truncated');
      const height = u16be(b, p + 3);
      const width = u16be(b, p + 5);
      if (width === 0 || height === 0) {
        throw new MediaError('TT_MEDIA_TYPE', 'JPEG zero dimension');
      }
      return { width, height };
    }
    p += len;
  }
  throw new MediaError('TT_MEDIA_TYPE', 'JPEG frame header not found within scan bound');
}

function pngDims(b: Uint8Array): Dimensions {
  if (b.length < 33 || u32be(b, 8) !== 13 || !ascii(b, 12, 'IHDR')) {
    throw new MediaError('TT_MEDIA_TYPE', 'PNG IHDR missing or not first chunk');
  }
  const width = u32be(b, 16);
  const height = u32be(b, 20);
  if (width === 0 || height === 0 || width > 0x7fffffff || height > 0x7fffffff) {
    throw new MediaError('TT_MEDIA_TYPE', 'PNG dimensions invalid');
  }
  return { width, height };
}

function webpDims(b: Uint8Array): Dimensions {
  if (b.length < 25) throw new MediaError('TT_MEDIA_TYPE', 'WebP too short');
  if (ascii(b, 12, 'VP8X')) {
    if (b.length < 30) throw new MediaError('TT_MEDIA_TYPE', 'WebP VP8X chunk truncated');
    const flags = u8(b, 20);
    if (flags & 0x02) throw new MediaError('TT_MEDIA_TYPE', 'animated WebP is not allowed');
    return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  }
  if (ascii(b, 12, 'VP8L')) {
    if (u8(b, 20) !== 0x2f) throw new MediaError('TT_MEDIA_TYPE', 'VP8L signature missing');
    const bits = u32le(b, 21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (ascii(b, 12, 'VP8 ')) {
    if (b.length < 30) throw new MediaError('TT_MEDIA_TYPE', 'WebP VP8 chunk truncated');
    if (u8(b, 23) !== 0x9d || u8(b, 24) !== 0x01 || u8(b, 25) !== 0x2a) {
      throw new MediaError('TT_MEDIA_TYPE', 'VP8 start code missing');
    }
    const width = u16le(b, 26) & 0x3fff;
    const height = u16le(b, 28) & 0x3fff;
    if (width === 0 || height === 0) throw new MediaError('TT_MEDIA_TYPE', 'VP8 zero dimension');
    return { width, height };
  }
  throw new MediaError('TT_MEDIA_TYPE', 'WebP first chunk is not VP8, VP8L or VP8X');
}

/** Parse image dimensions from container header within bounded byte scan. */
export function parseDimensions(b: Uint8Array, kind: ImageKind): Dimensions {
  switch (kind) {
    case 'jpeg':
      return jpegDims(b);
    case 'png':
      return pngDims(b);
    case 'webp':
      return webpDims(b);
  }
}

/** Check that dimensions stay within max longest side and max total pixels (Req 4.8, 4.21). */
export function checkBudget(d: Dimensions, maxSide = MAX_SIDE, maxPixels = MAX_PIXELS): void {
  const longest = Math.max(d.width, d.height);
  const totalPixels = d.width * d.height;
  if (longest > maxSide || totalPixels > maxPixels) {
    throw new MediaError(
      'TT_MEDIA_DIMENSIONS',
      `dimensions ${d.width}x${d.height} exceed longest side ${maxSide}px or ${maxPixels} pixels`
    );
  }
}
