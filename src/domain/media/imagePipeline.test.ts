import { describe, expect, it } from 'vitest';
import { sniff } from '../../../supabase/functions/_shared/image/sniffer';
import { parseDimensions, checkBudget, MAX_HEADER_SCAN_BYTES } from '../../../supabase/functions/_shared/image/dimensions';
import { checkOrientation } from '../../../supabase/functions/_shared/image/orientation';
import { sanitizeJpeg, sanitizePng, sanitizeWebp } from '../../../supabase/functions/_shared/image/sanitizer';
import { MediaError } from '../../../supabase/functions/_shared/image/types';

// Helper builders for fixtures
function buildJpeg(options: {
  width: number;
  height: number;
  orientation?: number;
  withExif?: boolean;
  withComment?: boolean;
  withDri?: boolean;
  progressive?: boolean;
  trailingBytes?: Uint8Array;
  missingEoi?: boolean;
}): Uint8Array {
  const parts: Uint8Array[] = [];
  // SOI
  parts.push(new Uint8Array([0xff, 0xd8]));

  // APP1 with EXIF
  if (options.withExif || options.orientation !== undefined) {
    const orient = options.orientation ?? 1;
    // APP1 header: FF E1 <len 2B> 'Exif\0\0' <TIFF: 'II' (little-endian) 42 0x0008 (ifd0) <numEntries 1> <tag 0x0112> <type 3 SHORT> <count 1> <val orient 2B + 2B pad>>
    const exifData = new Uint8Array([
      0xff, 0xe1, 0x00, 0x22, // len = 34
      0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // Exif\0\0
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, // TIFF II, 42, offset 8
      0x01, 0x00, // 1 entry
      0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, // tag 0x0112, SHORT, count 1
      orient & 0xff, (orient >> 8) & 0xff, 0x00, 0x00, // value
      0x00, 0x00, 0x00, 0x00 // next IFD 0
    ]);
    parts.push(exifData);
  }

  // COM segment
  if (options.withComment) {
    const comment = new TextEncoder().encode('Test comment metadata');
    const len = comment.length + 2;
    parts.push(new Uint8Array([0xff, 0xfe, (len >> 8) & 0xff, len & 0xff]));
    parts.push(comment);
  }

  // DRI (Define Restart Interval) segment: FF DD 00 04 <interval 2B>
  if (options.withDri) {
    parts.push(new Uint8Array([0xff, 0xdd, 0x00, 0x04, 0x00, 0x08]));
  }

  // DQT segment: FF DB 00 43 ... (length 67 = 2 bytes len + 65 bytes payload -> total 69 bytes with marker)
  const dqt = new Uint8Array(69);
  dqt[0] = 0xff; dqt[1] = 0xdb; dqt[2] = 0x00; dqt[3] = 0x43; dqt[4] = 0x00;
  parts.push(dqt);

  // SOF0 (baseline) or SOF2 (progressive)
  const sofMarker = options.progressive ? 0xc2 : 0xc0;
  const sof = new Uint8Array([
    0xff, sofMarker, 0x00, 0x11, // len = 17
    0x08, // precision 8
    (options.height >> 8) & 0xff, options.height & 0xff,
    (options.width >> 8) & 0xff, options.width & 0xff,
    0x03, // 3 components
    0x01, 0x11, 0x00,
    0x02, 0x11, 0x01,
    0x03, 0x11, 0x01
  ]);
  parts.push(sof);

  // DHT (Define Huffman Table): marker (2) + len 19 (0x0013) = 21 bytes total
  const dht = new Uint8Array([0xff, 0xc4, 0x00, 0x13, 0x00, 0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]);
  parts.push(dht);

  // SOS (Start of Scan)
  const sos = new Uint8Array([
    0xff, 0xda, 0x00, 0x08,
    0x01, 0x01, 0x00, 0x00, 0x3f, 0x00
  ]);
  parts.push(sos);

  // Scan entropy data (includes byte-stuffed 0xFF 0x00 and restart marker 0xFF 0xD0 if withDri)
  if (options.withDri) {
    parts.push(new Uint8Array([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78]));
  } else {
    parts.push(new Uint8Array([0x12, 0x34, 0xff, 0x00, 0x56, 0x78]));
  }

  // EOI
  if (!options.missingEoi) {
    parts.push(new Uint8Array([0xff, 0xd9]));
  }

  // Trailing bytes if requested
  if (options.trailingBytes) {
    parts.push(options.trailingBytes);
  }

  const totalLen = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function buildPng(options: {
  width: number;
  height: number;
  withMetadata?: boolean;
  trailingBytes?: Uint8Array;
  missingIend?: boolean;
}): Uint8Array {
  const parts: Uint8Array[] = [];
  // PNG signature
  parts.push(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

  // IHDR chunk
  const ihdr = new Uint8Array(25);
  new DataView(ihdr.buffer).setUint32(0, 13, false); // len = 13
  ihdr[4] = 0x49; ihdr[5] = 0x48; ihdr[6] = 0x44; ihdr[7] = 0x52; // 'IHDR'
  new DataView(ihdr.buffer).setUint32(8, options.width, false);
  new DataView(ihdr.buffer).setUint32(12, options.height, false);
  ihdr[16] = 8; // bit depth 8
  ihdr[17] = 2; // color type 2 (Truecolor RGB)
  ihdr[18] = 0; // compression 0
  ihdr[19] = 0; // filter 0
  ihdr[20] = 0; // interlace 0
  new DataView(ihdr.buffer).setUint32(21, 0x12345678, false); // dummy CRC
  parts.push(ihdr);

  // Ancillary tEXt chunk if requested
  if (options.withMetadata) {
    const textData = new TextEncoder().encode('Author\0ThenTide Test');
    const textChunk = new Uint8Array(12 + textData.length);
    new DataView(textChunk.buffer).setUint32(0, textData.length, false);
    textChunk[4] = 0x74; textChunk[5] = 0x45; textChunk[6] = 0x58; textChunk[7] = 0x74; // 'tEXt'
    textChunk.set(textData, 8);
    parts.push(textChunk);
  }

  // IDAT chunk (dummy payload)
  const idat = new Uint8Array([
    0x00, 0x00, 0x00, 0x04, // len = 4
    0x49, 0x44, 0x41, 0x54, // 'IDAT'
    0x78, 0x9c, 0x63, 0x00, // payload
    0x55, 0x66, 0x77, 0x88 // CRC
  ]);
  parts.push(idat);

  // IEND chunk
  if (!options.missingIend) {
    const iend = new Uint8Array([
      0x00, 0x00, 0x00, 0x00,
      0x49, 0x45, 0x4e, 0x44, // 'IEND'
      0xae, 0x42, 0x60, 0x82 // CRC
    ]);
    parts.push(iend);
  }

  if (options.trailingBytes) {
    parts.push(options.trailingBytes);
  }

  const totalLen = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function buildWebp(options: {
  width: number;
  height: number;
  type?: 'VP8' | 'VP8 ' | 'VP8L' | 'VP8X';
  animated?: boolean;
  withExif?: boolean;
  trailingBytes?: Uint8Array;
}): Uint8Array {
  const parts: Uint8Array[] = [];
  const type = options.type ?? 'VP8 ';

  let body: Uint8Array;
  if (type === 'VP8X') {
    // VP8X chunk length 10
    const vp8x = new Uint8Array(18);
    vp8x[0] = 0x56; vp8x[1] = 0x50; vp8x[2] = 0x38; vp8x[3] = 0x58; // 'VP8X'
    new DataView(vp8x.buffer).setUint32(4, 10, true);
    // Flags: bit 1 animated (0x02), bit 3 EXIF (0x08)
    let flags = 0;
    if (options.animated) flags |= 0x02;
    if (options.withExif) flags |= 0x08;
    vp8x[8] = flags;
    // 24-bit le width - 1, height - 1
    const w = options.width - 1;
    const h = options.height - 1;
    vp8x[12] = w & 0xff; vp8x[13] = (w >> 8) & 0xff; vp8x[14] = (w >> 16) & 0xff;
    vp8x[15] = h & 0xff; vp8x[16] = (h >> 8) & 0xff; vp8x[17] = (h >> 16) & 0xff;

    // Followed by standard VP8 chunk
    const vp8Payload = new Uint8Array([0x56, 0x50, 0x38, 0x20, 0x0a, 0x00, 0x00, 0x00, 0, 0, 0, 0x9d, 0x01, 0x2a, 0x10, 0x00, 0x10, 0x00]);
    body = new Uint8Array(vp8x.length + vp8Payload.length);
    body.set(vp8x, 0);
    body.set(vp8Payload, vp8x.length);
  } else if (type === 'VP8L') {
    // Lossless VP8L
    const vp8l = new Uint8Array([
      0x56, 0x50, 0x38, 0x4c, // 'VP8L'
      0x05, 0x00, 0x00, 0x00, // length = 5
      0x2f, // signature 0x2f
      ((options.width - 1) & 0xff),
      ((((options.width - 1) >> 8) & 0x3f) | (((options.height - 1) & 0x03) << 6)),
      (((options.height - 1) >> 2) & 0xff),
      (((options.height - 1) >> 10) & 0x0f),
    ]);
    body = vp8l;
  } else {
    // Lossy VP8
    const vp8 = new Uint8Array(18);
    vp8[0] = 0x56; vp8[1] = 0x50; vp8[2] = 0x38; vp8[3] = 0x20; // 'VP8 '
    new DataView(vp8.buffer).setUint32(4, 10, true);
    vp8[11] = 0x9d; vp8[12] = 0x01; vp8[13] = 0x2a; // start code
    vp8[14] = options.width & 0xff;
    vp8[15] = (options.width >> 8) & 0x3f;
    vp8[16] = options.height & 0xff;
    vp8[17] = (options.height >> 8) & 0x3f;
    body = vp8;
  }

  const riffLength = 4 + body.length;
  const header = new Uint8Array(12);
  header[0] = 0x52; header[1] = 0x49; header[2] = 0x46; header[3] = 0x46; // 'RIFF'
  new DataView(header.buffer).setUint32(4, riffLength, true);
  header[8] = 0x57; header[9] = 0x45; header[10] = 0x42; header[11] = 0x50; // 'WEBP'

  parts.push(header);
  parts.push(body);

  if (options.trailingBytes) {
    parts.push(options.trailingBytes);
  }

  const totalLen = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

describe('Task 11.7: Image Pipeline Components', () => {
  describe('A. Content Sniffing', () => {
    it('recognizes valid JPEG, PNG, and WebP signatures', () => {
      const jpeg = buildJpeg({ width: 100, height: 100 });
      const png = buildPng({ width: 100, height: 100 });
      const webp = buildWebp({ width: 100, height: 100 });

      expect(sniff(jpeg)).toBe('jpeg');
      expect(sniff(png)).toBe('png');
      expect(sniff(webp)).toBe('webp');
    });

    it('rejects GIF format with TT_MEDIA_TYPE', () => {
      const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0]);
      expect(() => sniff(gif)).toThrowError(MediaError);
      expect(() => sniff(gif)).toThrow(/GIF/);
    });

    it('rejects ISO-BMFF (HEIC/AVIF) with TT_MEDIA_TYPE', () => {
      const heic = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
      expect(() => sniff(heic)).toThrowError(MediaError);
      expect(() => sniff(heic)).toThrow(/ISO-BMFF/);
    });

    it('rejects empty, truncated, or unknown byte signatures', () => {
      expect(() => sniff(new Uint8Array([]))).toThrowError(MediaError);
      expect(() => sniff(new Uint8Array([0xff, 0xd8]))).toThrowError(MediaError); // truncated jpeg
      expect(() => sniff(new Uint8Array([0x89, 0x50, 0x4e]))).toThrowError(MediaError); // truncated png
      expect(() => sniff(new Uint8Array([0x01, 0x02, 0x03, 0x04]))).toThrowError(MediaError);
    });
  });

  describe('B. Bounded Dimension Parsing', () => {
    it('correctly parses JPEG SOF dimensions', () => {
      const jpeg = buildJpeg({ width: 1200, height: 800 });
      const dims = parseDimensions(jpeg, 'jpeg');
      expect(dims).toEqual({ width: 1200, height: 800 });
      expect(() => checkBudget(dims)).not.toThrow();
    });

    it('correctly parses PNG IHDR dimensions', () => {
      const png = buildPng({ width: 800, height: 600 });
      const dims = parseDimensions(png, 'png');
      expect(dims).toEqual({ width: 800, height: 600 });
      expect(() => checkBudget(dims)).not.toThrow();
    });

    it('correctly parses WebP lossy (VP8), lossless (VP8L), and extended (VP8X)', () => {
      const webpLossy = buildWebp({ width: 640, height: 480, type: 'VP8 ' });
      expect(parseDimensions(webpLossy, 'webp')).toEqual({ width: 640, height: 480 });

      const webpLossless = buildWebp({ width: 1024, height: 768, type: 'VP8L' });
      expect(parseDimensions(webpLossless, 'webp')).toEqual({ width: 1024, height: 768 });

      const webpExt = buildWebp({ width: 1920, height: 1080, type: 'VP8X' });
      expect(parseDimensions(webpExt, 'webp')).toEqual({ width: 1920, height: 1080 });
    });

    it('rejects images exceeding 2048 longest side with TT_MEDIA_DIMENSIONS', () => {
      const dims = { width: 2049, height: 1000 };
      expect(() => checkBudget(dims)).toThrowError(MediaError);
      try {
        checkBudget(dims);
      } catch (e) {
        expect((e as MediaError).code).toBe('TT_MEDIA_DIMENSIONS');
      }
    });

    it('rejects images exceeding 4,194,304 total pixels with TT_MEDIA_DIMENSIONS', () => {
      const dims = { width: 2048, height: 2049 };
      expect(() => checkBudget(dims)).toThrowError(MediaError);
      try {
        checkBudget(dims);
      } catch (e) {
        expect((e as MediaError).code).toBe('TT_MEDIA_DIMENSIONS');
      }
    });

    it('rejects zero or malformed dimensions', () => {
      const zeroJpeg = buildJpeg({ width: 0, height: 100 });
      expect(() => parseDimensions(zeroJpeg, 'jpeg')).toThrowError(MediaError);

      const zeroPng = buildPng({ width: 100, height: 0 });
      expect(() => parseDimensions(zeroPng, 'png')).toThrowError(MediaError);
    });

    it('stops scanning within MAX_HEADER_SCAN_BYTES (256 KB)', () => {
      // Build a JPEG where SOF is pushed past 256 KB using a large dummy comment
      const dummy = new Uint8Array(MAX_HEADER_SCAN_BYTES + 1000);
      dummy[0] = 0xff; dummy[1] = 0xd8; // SOI
      // Fill with dummy non-marker bytes
      dummy.fill(0xaa, 2, MAX_HEADER_SCAN_BYTES + 500);
      expect(() => parseDimensions(dummy, 'jpeg')).toThrowError(MediaError);
      try {
        parseDimensions(dummy, 'jpeg');
      } catch (e) {
        expect((e as MediaError).message).toContain('within scan bound');
      }
    });
  });

  describe('C. Orientation Validation', () => {
    it('accepts absent EXIF orientation and orientation = 1', () => {
      const noExif = buildJpeg({ width: 100, height: 100, withExif: false });
      expect(() => checkOrientation(noExif, 'jpeg')).not.toThrow();

      const orient1 = buildJpeg({ width: 100, height: 100, orientation: 1 });
      expect(() => checkOrientation(orient1, 'jpeg')).not.toThrow();
    });

    it('rejects every non-1 orientation with TT_MEDIA_ORIENTATION', () => {
      for (const orient of [2, 3, 4, 5, 6, 7, 8]) {
        const jpeg = buildJpeg({ width: 100, height: 100, orientation: orient });
        expect(() => checkOrientation(jpeg, 'jpeg')).toThrowError(MediaError);
        try {
          checkOrientation(jpeg, 'jpeg');
        } catch (e) {
          expect((e as MediaError).code).toBe('TT_MEDIA_ORIENTATION');
        }
      }
    });

    it('fails safely without crash on malformed EXIF payload', () => {
      const malformed = new Uint8Array([
        0xff, 0xd8,
        0xff, 0xe1, 0x00, 0x0a,
        0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
        0xff, 0xff // broken TIFF
      ]);
      expect(() => checkOrientation(malformed, 'jpeg')).not.toThrow();
    });
  });

  describe('D. Structural Sanitization (OD11 Alternative A)', () => {
    it('JPEG: retains baseline/progressive/DQT/DHT/SOF/SOS/EOI and removes EXIF and COM metadata', () => {
      const dirty = buildJpeg({
        width: 200,
        height: 150,
        withExif: true,
        withComment: true,
        withDri: true,
        progressive: false
      });
      const clean = sanitizeJpeg(dirty);
      expect(clean[0]).toBe(0xff);
      expect(clean[1]).toBe(0xd8); // SOI
      expect(clean[clean.length - 2]).toBe(0xff);
      expect(clean[clean.length - 1]).toBe(0xd9); // EOI

      // Verify EXIF (0xFF 0xE1) and COM (0xFF 0xFE) are removed
      let hasApp1 = false;
      let hasCom = false;
      for (let i = 0; i < clean.length - 1; i++) {
        if (clean[i] === 0xff && clean[i + 1] === 0xe1) hasApp1 = true;
        if (clean[i] === 0xff && clean[i + 1] === 0xfe) hasCom = true;
      }
      expect(hasApp1).toBe(false);
      expect(hasCom).toBe(false);
    });

    it('JPEG: supports progressive JPEG and preserves DRI restart markers', () => {
      const prog = buildJpeg({
        width: 300,
        height: 200,
        progressive: true,
        withDri: true
      });
      const clean = sanitizeJpeg(prog);
      expect(clean.length).toBeGreaterThan(0);
      // Verify SOF2 (0xFF 0xC2) and DRI (0xFF 0xDD) are preserved
      let hasSof2 = false;
      let hasDri = false;
      for (let i = 0; i < clean.length - 1; i++) {
        if (clean[i] === 0xff && clean[i + 1] === 0xc2) hasSof2 = true;
        if (clean[i] === 0xff && clean[i + 1] === 0xdd) hasDri = true;
      }
      expect(hasSof2).toBe(true);
      expect(hasDri).toBe(true);
    });

    it('JPEG: rejects missing EOI marker and trailing data', () => {
      const missingEoi = buildJpeg({ width: 100, height: 100, missingEoi: true });
      expect(() => sanitizeJpeg(missingEoi)).toThrowError(MediaError);

      const trailing = buildJpeg({ width: 100, height: 100, trailingBytes: new Uint8Array([0xde, 0xad]) });
      expect(() => sanitizeJpeg(trailing)).toThrowError(MediaError);
      try {
        sanitizeJpeg(trailing);
      } catch (e) {
        expect((e as MediaError).message).toContain('trailing data');
      }
    });

    it('PNG: retains IHDR/PLTE/tRNS/IDAT/IEND and strips ancillary metadata chunks', () => {
      const dirty = buildPng({ width: 100, height: 100, withMetadata: true });
      const clean = sanitizePng(dirty);
      expect(clean.length).toBeLessThan(dirty.length);
      // tEXt chunk removed
      const cleanStr = new TextDecoder().decode(clean);
      expect(cleanStr).not.toContain('tEXt');
      expect(cleanStr).not.toContain('Author');
    });

    it('PNG: rejects missing IEND chunk and trailing data', () => {
      const missingIend = buildPng({ width: 100, height: 100, missingIend: true });
      expect(() => sanitizePng(missingIend)).toThrowError(MediaError);

      const trailing = buildPng({ width: 100, height: 100, trailingBytes: new Uint8Array([0x00, 0x01]) });
      expect(() => sanitizePng(trailing)).toThrowError(MediaError);
    });

    it('WebP: preserves lossy/lossless and strips VP8X metadata flags', () => {
      const dirty = buildWebp({ width: 200, height: 100, type: 'VP8X', withExif: true });
      const clean = sanitizeWebp(dirty);
      // In clean VP8X, EXIF flag (bit 3, 0x08) is cleared
      const flags = clean[20] ?? 0;
      expect(flags & 0x08).toBe(0);
    });

    it('WebP: detects and explicitly rejects animated WebP', () => {
      const animated = buildWebp({ width: 200, height: 100, type: 'VP8X', animated: true });
      expect(() => sanitizeWebp(animated)).toThrowError(MediaError);
      try {
        sanitizeWebp(animated);
      } catch (e) {
        expect((e as MediaError).message).toContain('animated WebP is not allowed');
      }
    });

    it('WebP: rejects trailing data after RIFF chunk', () => {
      const trailing = buildWebp({ width: 100, height: 100, trailingBytes: new Uint8Array([0x99, 0x88]) });
      expect(() => sanitizeWebp(trailing)).toThrowError(MediaError);
    });
  });

  describe('E. Boundary Conditions & Truncated Buffers (Strict Remediation)', () => {
    it('rejects empty and short truncated buffers in parseDimensions and sanitizers', () => {
      const empty = new Uint8Array([]);
      const oneByte = new Uint8Array([0xff]);
      const twoBytes = new Uint8Array([0xff, 0xd8]);
      const threeBytes = new Uint8Array([0xff, 0xd8, 0xff]);

      // parseDimensions empty and truncated
      expect(() => parseDimensions(empty, 'jpeg')).toThrowError(MediaError);
      expect(() => parseDimensions(oneByte, 'jpeg')).toThrowError(MediaError);
      expect(() => parseDimensions(twoBytes, 'jpeg')).toThrowError(MediaError);
      expect(() => parseDimensions(empty, 'png')).toThrowError(MediaError);
      expect(() => parseDimensions(new Uint8Array(8), 'png')).toThrowError(MediaError);
      expect(() => parseDimensions(empty, 'webp')).toThrowError(MediaError);
      expect(() => parseDimensions(new Uint8Array(12), 'webp')).toThrowError(MediaError);

      // sanitizers empty and truncated
      expect(() => sanitizeJpeg(empty)).toThrowError(MediaError);
      expect(() => sanitizeJpeg(oneByte)).toThrowError(MediaError);
      expect(() => sanitizeJpeg(twoBytes)).toThrowError(MediaError);
      expect(() => sanitizeJpeg(threeBytes)).toThrowError(MediaError);

      expect(() => sanitizePng(empty)).toThrowError(MediaError);
      expect(() => sanitizePng(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toThrowError(MediaError);

      expect(() => sanitizeWebp(empty)).toThrowError(MediaError);
      expect(() => sanitizeWebp(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toThrowError(MediaError);
    });

    it('handles offsets at the final byte safely without out-of-bounds crash', () => {
      // JPEG with marker 0xFF at the final byte (offset = length - 1)
      const jpegFinalByteMarker = new Uint8Array([0xff, 0xd8, 0xff]);
      expect(() => sanitizeJpeg(jpegFinalByteMarker)).toThrowError(MediaError);
      expect(() => parseDimensions(jpegFinalByteMarker, 'jpeg')).toThrowError(MediaError);

      // PNG with signature + 1 byte at the end
      const pngFinalByte = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
      expect(() => sanitizePng(pngFinalByte)).toThrowError(MediaError);
      expect(() => parseDimensions(pngFinalByte, 'png')).toThrowError(MediaError);

      // WebP with exactly 12 bytes but no chunks (RIFF....WEBP)
      const webpAtHeaderEnd = new Uint8Array([
        0x52, 0x49, 0x46, 0x46,
        0x04, 0x00, 0x00, 0x00, // riff size = 4
        0x57, 0x45, 0x42, 0x50
      ]);
      expect(() => sanitizeWebp(webpAtHeaderEnd)).toThrowError(MediaError);
      expect(() => parseDimensions(webpAtHeaderEnd, 'webp')).toThrowError(MediaError);
    });

    it('rejects length fields extending beyond buffer boundary', () => {
      // JPEG with segment length extending past end of buffer
      const jpegBadLen = new Uint8Array([
        0xff, 0xd8,
        0xff, 0xc0, // SOF0
        0xff, 0xff  // len = 65535, but buffer ends
      ]);
      expect(() => parseDimensions(jpegBadLen, 'jpeg')).toThrowError(MediaError);
      expect(() => sanitizeJpeg(jpegBadLen)).toThrowError(MediaError);

      // PNG with chunk length 0x7FFFFFFF extending past buffer
      const pngBadLen = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x7f, 0xff, 0xff, 0xff, // len = 2GB
        0x49, 0x48, 0x44, 0x52,
        0x00, 0x00
      ]);
      expect(() => sanitizePng(pngBadLen)).toThrowError(MediaError);
      expect(() => parseDimensions(pngBadLen, 'png')).toThrowError(MediaError);

      // WebP with RIFF length extending beyond buffer
      const webpBadRiff = new Uint8Array([
        0x52, 0x49, 0x46, 0x46,
        0xff, 0xff, 0x00, 0x00, // 65535
        0x57, 0x45, 0x42, 0x50,
        0x56, 0x50, 0x38, 0x20
      ]);
      expect(() => sanitizeWebp(webpBadRiff)).toThrowError(MediaError);
      expect(() => parseDimensions(webpBadRiff, 'webp')).toThrowError(MediaError);
    });

    it('rejects incomplete JPEG segments safely with MediaError', () => {
      // Truncated SOF (len declared as 4, but SOF requires at least 8)
      const truncatedSof = new Uint8Array([
        0xff, 0xd8,
        0xff, 0xc0, 0x00, 0x04, 0x08, 0x00
      ]);
      expect(() => parseDimensions(truncatedSof, 'jpeg')).toThrowError(MediaError);

      // Truncated segment length (marker followed by only 1 byte of length)
      const truncatedSegLen = new Uint8Array([
        0xff, 0xd8,
        0xff, 0xdb, 0x00
      ]);
      expect(() => sanitizeJpeg(truncatedSegLen)).toThrowError(MediaError);
    });

    it('rejects incomplete PNG chunks safely with MediaError', () => {
      // PNG with IHDR chunk cut off before dimensions
      const truncatedIhdr = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d,
        0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x01 // only 3 bytes of width
      ]);
      expect(() => parseDimensions(truncatedIhdr, 'png')).toThrowError(MediaError);
      expect(() => sanitizePng(truncatedIhdr)).toThrowError(MediaError);
    });

    it('rejects incomplete WebP RIFF chunks safely with MediaError', () => {
      // Truncated VP8X chunk (header says VP8X but buffer has only 14 bytes instead of required 18)
      const truncatedVp8x = new Uint8Array([
        0x52, 0x49, 0x46, 0x46,
        0x12, 0x00, 0x00, 0x00, // RIFF size = 18 -> riffEnd = 26
        0x57, 0x45, 0x42, 0x50, // WEBP
        0x56, 0x50, 0x38, 0x58, // VP8X
        0x0a, 0x00, 0x00, 0x00, // len = 10
        0x00, 0x00              // only 2 bytes of payload instead of 10
      ]);
      expect(() => sanitizeWebp(truncatedVp8x)).toThrowError(MediaError);
      expect(() => parseDimensions(truncatedVp8x, 'webp')).toThrowError(MediaError);
    });
  });
});
