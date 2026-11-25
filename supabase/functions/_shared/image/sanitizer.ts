// Structural container sanitizer (OD11 Alternative A, Req 4.21)
// Rewrites image container to drop all metadata (EXIF, XMP, IPTC, ICC, COM)
// without re-encoding pixels.
import { type ImageKind, MediaError } from './types.ts';

const bad = (m: string) => new MediaError('TT_MEDIA_TYPE', `structure: ${m}`);

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function u32beSafe(b: Uint8Array, o: number): number {
  if (o < 0 || o + 4 > b.length) throw bad('truncated chunk');
  const b0 = b[o];
  const b1 = b[o + 1];
  const b2 = b[o + 2];
  const b3 = b[o + 3];
  if (b0 === undefined || b1 === undefined || b2 === undefined || b3 === undefined) {
    throw bad('truncated chunk');
  }
  return (((b0 * 0x1000000) + ((b1 << 16) | (b2 << 8) | b3)) >>> 0);
}

function u32leSafe(b: Uint8Array, o: number): number {
  if (o < 0 || o + 4 > b.length) throw bad('truncated chunk');
  const b0 = b[o];
  const b1 = b[o + 1];
  const b2 = b[o + 2];
  const b3 = b[o + 3];
  if (b0 === undefined || b1 === undefined || b2 === undefined || b3 === undefined) {
    throw bad('truncated chunk');
  }
  return ((b0 | (b1 << 8) | (b2 << 16) | (b3 * 0x1000000)) >>> 0);
}

function chunkType(b: Uint8Array, o: number): string {
  if (o < 0 || o + 4 > b.length) throw bad('truncated chunk type');
  const b0 = b[o];
  const b1 = b[o + 1];
  const b2 = b[o + 2];
  const b3 = b[o + 3];
  if (b0 === undefined || b1 === undefined || b2 === undefined || b3 === undefined) {
    throw bad('truncated chunk type');
  }
  return String.fromCharCode(b0, b1, b2, b3);
}

export function sanitizeJpeg(b: Uint8Array): Uint8Array {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) {
    throw bad('invalid JPEG header');
  }

  const outHeader: number[] = [0xff, 0xd8];
  const chunks: Uint8Array[] = [];
  let p = 2;
  let sawSof = false;
  let sawSos = false;

  const push = (from: number, to: number) => chunks.push(b.subarray(from, to));
  let runStart = -1;
  const flush = (end: number) => {
    if (runStart >= 0) {
      push(runStart, end);
      runStart = -1;
    }
  };

  while (p < b.length) {
    const markerPrefix = b[p];
    if (markerPrefix === undefined || markerPrefix !== 0xff) {
      throw bad('expected marker 0xFF');
    }
    let q = p + 1;
    while (q < b.length) {
      const bq = b[q];
      if (bq !== 0xff) break;
      q++;
    }
    if (q >= b.length) throw bad('truncated marker');

    const m = b[q];
    if (m === undefined) throw bad('truncated marker');
    const segStart = q - 1;

    if (m === 0xd9) {
      // EOI marker
      if (!sawSos) throw bad('EOI before scan data');
      flush(segStart);
      push(segStart, q + 1);

      // Trailing data verification (Req 4.21: no trailing data after EOI)
      if (q + 1 < b.length) {
        throw bad('JPEG has trailing data after EOI marker');
      }

      return concat([new Uint8Array(outHeader), ...chunks]);
    }

    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8) || m === 0x00) {
      throw bad('unexpected standalone marker');
    }

    if (q + 2 >= b.length) throw bad('truncated segment length');
    const b1 = b[q + 1];
    const b2 = b[q + 2];
    if (b1 === undefined || b2 === undefined) throw bad('truncated segment length');
    const len = (b1 << 8) | b2;
    const end = q + 1 + len;
    if (len < 2 || end > b.length) throw bad('segment length out of bounds');

    // Drop APPn (0xE0..0xEF) and COM (0xFE)
    const drop = (m >= 0xe0 && m <= 0xef) || m === 0xfe;
    if (!drop) {
      if (runStart < 0) runStart = segStart;
    } else {
      flush(segStart);
    }

    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      sawSof = true;
    }

    p = end;

    if (m === 0xda) {
      // SOS: Start of Scan; entropy-coded data follows until next marker
      if (!sawSof) throw bad('scan data before frame header');
      sawSos = true;
      while (p + 1 < b.length) {
        const cur = b[p];
        const next = b[p + 1];
        if (cur === 0xff && next !== undefined && next !== 0x00 && !(next >= 0xd0 && next <= 0xd7)) {
          break;
        }
        p++;
      }
    }
  }

  throw bad('missing EOI marker');
}

export function sanitizePng(b: Uint8Array): Uint8Array {
  if (b.length < 8) throw bad('PNG too short');
  // Keep only IHDR, PLTE, tRNS, IDAT, IEND
  const keep = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let p = 8;

  while (p + 12 <= b.length) {
    const len = u32beSafe(b, p);
    if (len > 0x7fffffff || p + 12 + len > b.length) {
      throw bad('PNG chunk length out of range');
    }
    const type = chunkType(b, p + 4);
    if (keep.has(type)) {
      parts.push(b.subarray(p, p + 12 + len));
    }
    p += 12 + len;
    if (type === 'IEND') {
      if (p < b.length) {
        throw bad('PNG has trailing data after IEND chunk');
      }
      return concat(parts);
    }
  }

  throw bad('missing IEND chunk');
}

export function sanitizeWebp(b: Uint8Array): Uint8Array {
  if (b.length < 12) throw bad('WebP too short');

  const riffEnd = 8 + u32leSafe(b, 4);
  if (riffEnd > b.length || riffEnd < 20) {
    throw bad('RIFF size out of bounds');
  }

  const keep = new Set(['VP8 ', 'VP8L', 'ALPH']);
  const parts: Uint8Array[] = [];
  let p = 12;
  let vp8x: Uint8Array | undefined;

  while (p + 8 <= riffEnd) {
    const type = chunkType(b, p);
    const len = u32leSafe(b, p + 4);
    const end = p + 8 + len + (len & 1);
    if (end > riffEnd + 1) {
      throw bad('WebP chunk length out of range');
    }

    if (type === 'VP8X') {
      if (p + 18 > riffEnd || p + 18 > b.length) {
        throw bad('truncated VP8X chunk');
      }
      const flags = b[p + 8];
      if (flags === undefined) {
        throw bad('truncated VP8X chunk');
      }
      if (flags & 0x02) {
        throw new MediaError('TT_MEDIA_TYPE', 'animated WebP is not allowed');
      }
      const vp8xChunk = b.slice(p, p + 18);
      const flagByte = vp8xChunk[8];
      if (flagByte !== undefined) {
        // Keep only alpha flag (bit 4, mask 0x10); clear ICC, EXIF, XMP, animation
        vp8xChunk[8] = flagByte & 0x10;
      }
      vp8x = vp8xChunk;
    } else if (keep.has(type)) {
      parts.push(b.subarray(p, Math.min(end, riffEnd)));
    }
    p = end;
  }

  if (parts.length === 0) {
    throw bad('no image chunk found in WebP');
  }

  if (riffEnd < b.length) {
    throw bad('WebP has trailing data after RIFF chunk');
  }

  const body = concat([
    new TextEncoder().encode('WEBP'),
    ...(vp8x ? [vp8x] : []),
    ...parts,
  ]);

  const out = new Uint8Array(8 + body.length);
  out.set(new TextEncoder().encode('RIFF'), 0);
  new DataView(out.buffer).setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
}

export function sanitize(b: Uint8Array, kind: ImageKind): Uint8Array {
  switch (kind) {
    case 'jpeg':
      return sanitizeJpeg(b);
    case 'png':
      return sanitizePng(b);
    case 'webp':
      return sanitizeWebp(b);
  }
}
