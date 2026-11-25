// EXIF orientation validation (Task 11.2, Req 4.21)
import { type ImageKind, MediaError } from './types.ts';

function u16(b: Uint8Array, o: number, le: boolean): number {
  const b0 = b[o] ?? 0;
  const b1 = b[o + 1] ?? 0;
  return le ? (b0 | (b1 << 8)) : ((b0 << 8) | b1);
}

function u32(b: Uint8Array, o: number, le: boolean): number {
  const b0 = b[o] ?? 0;
  const b1 = b[o + 1] ?? 0;
  const b2 = b[o + 2] ?? 0;
  const b3 = b[o + 3] ?? 0;
  return le
    ? (b0 | (b1 << 8) | (b2 << 16) | (b3 * 0x1000000)) >>> 0
    : (((b0 * 0x1000000) + ((b1 << 16) | (b2 << 8) | b3)) >>> 0);
}

/**
 * Checks TIFF IFD0 structure for the Orientation tag (0x0112).
 * Throws TT_MEDIA_ORIENTATION if orientation is present and not equal to 1.
 */
function checkTiffOrientation(tiff: Uint8Array, tiffOffset = 0): void {
  if (tiff.length < tiffOffset + 8) return;

  const le = tiff[tiffOffset] === 0x49 && tiff[tiffOffset + 1] === 0x49; // 'II'
  const be = tiff[tiffOffset] === 0x4d && tiff[tiffOffset + 1] === 0x4d; // 'MM'
  if (!le && !be) return; // not valid TIFF header

  const magic = u16(tiff, tiffOffset + 2, le);
  if (magic !== 42) return;

  const ifd0Offset = u32(tiff, tiffOffset + 4, le);
  let p = tiffOffset + ifd0Offset;
  if (p + 2 > tiff.length) return;

  const numEntries = u16(tiff, p, le);
  p += 2;

  for (let i = 0; i < numEntries && p + 12 <= tiff.length; i++) {
    const tag = u16(tiff, p, le);
    if (tag === 0x0112) {
      // Orientation tag found
      const val = u16(tiff, p + 8, le);
      if (val !== 1) {
        throw new MediaError('TT_MEDIA_ORIENTATION', `EXIF orientation is ${val}, expected 1 or absent`);
      }
      return;
    }
    p += 12;
  }
}

/** Check orientation: must be absent or 1. Any other orientation throws TT_MEDIA_ORIENTATION. */
export function checkOrientation(b: Uint8Array, kind: ImageKind): void {
  if (kind === 'jpeg') {
    let p = 2; // after SOI
    while (p + 4 <= b.length) {
      if (b[p] !== 0xff) break;
      const m = b[p + 1];
      if (m === 0xd9 || m === 0xda) break; // EOI or start of scan
      if (m === 0xff) { p++; continue; }
      const len = ((b[p + 2] ?? 0) << 8) | (b[p + 3] ?? 0);
      if (len < 2 || p + 2 + len > b.length) break;

      // APP1 marker (0xE1) with "Exif\0\0"
      if (
        m === 0xe1 &&
        len >= 8 &&
        b[p + 4] === 0x45 && // 'E'
        b[p + 5] === 0x78 && // 'x'
        b[p + 6] === 0x69 && // 'i'
        b[p + 7] === 0x66 && // 'f'
        b[p + 8] === 0x00 &&
        b[p + 9] === 0x00
      ) {
        const exifStart = p + 10;
        checkTiffOrientation(b.subarray(exifStart, p + 2 + len));
      }
      p += 2 + len;
    }
  } else if (kind === 'png') {
    let p = 8;
    while (p + 12 <= b.length) {
      const b0 = b[p] ?? 0;
      const b1 = b[p + 1] ?? 0;
      const b2 = b[p + 2] ?? 0;
      const b3 = b[p + 3] ?? 0;
      const len = ((b0 * 0x1000000) + ((b1 << 16) | (b2 << 8) | b3)) >>> 0;
      const type = String.fromCharCode(b[p + 4] ?? 0, b[p + 5] ?? 0, b[p + 6] ?? 0, b[p + 7] ?? 0);
      if (type === 'eXIf' && p + 12 + len <= b.length) {
        checkTiffOrientation(b.subarray(p + 8, p + 8 + len));
      }
      p += 12 + len;
      if (type === 'IEND') break;
    }
  } else if (kind === 'webp') {
    let p = 12;
    while (p + 8 <= b.length) {
      const type = String.fromCharCode(b[p] ?? 0, b[p + 1] ?? 0, b[p + 2] ?? 0, b[p + 3] ?? 0);
      const len = ((b[p + 4] ?? 0) | ((b[p + 5] ?? 0) << 8) | ((b[p + 6] ?? 0) << 16) | ((b[p + 7] ?? 0) * 0x1000000)) >>> 0;
      if (type === 'EXIF' && p + 8 + len <= b.length) {
        let tiffStart = p + 8;
        if (
          len >= 6 &&
          b[tiffStart] === 0x45 &&
          b[tiffStart + 1] === 0x78 &&
          b[tiffStart + 2] === 0x69 &&
          b[tiffStart + 3] === 0x66 &&
          b[tiffStart + 4] === 0x00 &&
          b[tiffStart + 5] === 0x00
        ) {
          tiffStart += 6;
        }
        checkTiffOrientation(b.subarray(tiffStart, p + 8 + len));
      }
      p += 8 + len + (len & 1);
    }
  }
}
