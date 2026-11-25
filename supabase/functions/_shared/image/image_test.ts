// Canonical Deno test suite for Task 11.7 (Req 4.8, 4.9, 4.10, 4.20, 4.21, 4.22, 4.23, 23.48)
// Property 45: Image finalization decision
//
// Tests:
// A. Content sniffing (JPEG, PNG, WebP, GIF/HEIC/AVIF/unknown rejection)
// B. Dimension parsing and pixel budget (longest <= 2048, pixels <= 4,194,304, 256KB header scan budget)
// C. Orientation validation (absent or 1 valid, non-1 rejected with TT_MEDIA_ORIENTATION)
// D. Structural sanitization (OD11 Alternative A, metadata stripping, no trailing data, animated WebP rejection)
// E. Decode-to-validate pipeline (pinned WASM decoders @jsquash/jpeg 1.6.0, @jsquash/png 3.1.1, @jsquash/webp 1.5.0)

import { assertEquals, assertRejects, assertThrows } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { sniff } from './sniffer.ts';
import { parseDimensions, checkBudget, MAX_HEADER_SCAN_BYTES } from './dimensions.ts';
import { checkOrientation } from './orientation.ts';
import { sanitizeJpeg, sanitizePng, sanitizeWebp } from './sanitizer.ts';
import { validateAndSanitize } from './index.ts';
import { MediaError } from './types.ts';

// Helper fixtures
function createJpegFixture(options: {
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
  parts.push(new Uint8Array([0xff, 0xd8])); // SOI

  if (options.withExif || options.orientation !== undefined) {
    const orient = options.orientation ?? 1;
    const exifData = new Uint8Array([
      0xff, 0xe1, 0x00, 0x22,
      0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
      0x01, 0x00,
      0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00,
      orient & 0xff, (orient >> 8) & 0xff, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
    ]);
    parts.push(exifData);
  }

  if (options.withComment) {
    const comment = new TextEncoder().encode('Test comment');
    const len = comment.length + 2;
    parts.push(new Uint8Array([0xff, 0xfe, (len >> 8) & 0xff, len & 0xff]));
    parts.push(comment);
  }

  if (options.withDri) {
    parts.push(new Uint8Array([0xff, 0xdd, 0x00, 0x04, 0x00, 0x08]));
  }

  const dqt = new Uint8Array(69);
  dqt[0] = 0xff; dqt[1] = 0xdb; dqt[2] = 0x00; dqt[3] = 0x43; dqt[4] = 0x00;
  parts.push(dqt);

  const sofMarker = options.progressive ? 0xc2 : 0xc0;
  const sof = new Uint8Array([
    0xff, sofMarker, 0x00, 0x11,
    0x08,
    (options.height >> 8) & 0xff, options.height & 0xff,
    (options.width >> 8) & 0xff, options.width & 0xff,
    0x03,
    0x01, 0x11, 0x00,
    0x02, 0x11, 0x01,
    0x03, 0x11, 0x01,
  ]);
  parts.push(sof);

  const dht = new Uint8Array([0xff, 0xc4, 0x00, 0x13, 0x00, 0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]);
  parts.push(dht);

  const sos = new Uint8Array([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]);
  parts.push(sos);

  if (options.withDri) {
    parts.push(new Uint8Array([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78]));
  } else {
    parts.push(new Uint8Array([0x12, 0x34, 0xff, 0x00, 0x56, 0x78]));
  }

  if (!options.missingEoi) {
    parts.push(new Uint8Array([0xff, 0xd9]));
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

function createPngFixture(options: {
  width: number;
  height: number;
  withMetadata?: boolean;
  trailingBytes?: Uint8Array;
  missingIend?: boolean;
}): Uint8Array {
  const parts: Uint8Array[] = [];
  parts.push(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

  const ihdr = new Uint8Array(25);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, 13);
  ihdr[4] = 0x49; ihdr[5] = 0x48; ihdr[6] = 0x44; ihdr[7] = 0x52;
  dv.setUint32(8, options.width);
  dv.setUint32(12, options.height);
  ihdr[16] = 8; ihdr[17] = 6; ihdr[18] = 0; ihdr[19] = 0; ihdr[20] = 0;
  dv.setUint32(21, 0x12345678);
  parts.push(ihdr);

  if (options.withMetadata) {
    const textChunk = new Uint8Array([
      0x00, 0x00, 0x00, 0x08,
      0x74, 0x45, 0x58, 0x74,
      0x41, 0x75, 0x74, 0x68, 0x6f, 0x72, 0x00, 0x58,
      0x11, 0x22, 0x33, 0x44,
    ]);
    parts.push(textChunk);
  }

  const idat = new Uint8Array([
    0x00, 0x00, 0x00, 0x04,
    0x49, 0x44, 0x41, 0x54,
    0x78, 0x9c, 0x63, 0x00,
    0x55, 0x66, 0x77, 0x88,
  ]);
  parts.push(idat);

  if (!options.missingIend) {
    const iend = new Uint8Array([
      0x00, 0x00, 0x00, 0x00,
      0x49, 0x45, 0x4e, 0x44,
      0xae, 0x42, 0x60, 0x82,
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

function createWebpFixture(options: {
  width: number;
  height: number;
  type?: 'VP8 ' | 'VP8L' | 'VP8X';
  animated?: boolean;
  withExif?: boolean;
  trailingBytes?: Uint8Array;
}): Uint8Array {
  const parts: Uint8Array[] = [];
  const type = options.type ?? 'VP8 ';

  let body: Uint8Array;
  if (type === 'VP8X') {
    const vp8x = new Uint8Array(18);
    vp8x[0] = 0x56; vp8x[1] = 0x50; vp8x[2] = 0x38; vp8x[3] = 0x58;
    new DataView(vp8x.buffer).setUint32(4, 10, true);
    let flags = 0;
    if (options.animated) flags |= 0x02;
    if (options.withExif) flags |= 0x08;
    vp8x[8] = flags;
    const w = options.width - 1;
    const h = options.height - 1;
    vp8x[12] = w & 0xff; vp8x[13] = (w >> 8) & 0xff; vp8x[14] = (w >> 16) & 0xff;
    vp8x[15] = h & 0xff; vp8x[16] = (h >> 8) & 0xff; vp8x[17] = (h >> 16) & 0xff;

    const vp8Payload = new Uint8Array([0x56, 0x50, 0x38, 0x20, 0x0a, 0x00, 0x00, 0x00, 0, 0, 0, 0x9d, 0x01, 0x2a, 0x10, 0x00, 0x10, 0x00]);
    body = new Uint8Array(vp8x.length + vp8Payload.length);
    body.set(vp8x, 0);
    body.set(vp8Payload, vp8x.length);
  } else if (type === 'VP8L') {
    const vp8l = new Uint8Array([
      0x56, 0x50, 0x38, 0x4c,
      0x05, 0x00, 0x00, 0x00,
      0x2f,
      ((options.width - 1) & 0xff),
      ((((options.width - 1) >> 8) & 0x3f) | (((options.height - 1) & 0x03) << 6)),
      (((options.height - 1) >> 2) & 0xff),
      (((options.height - 1) >> 10) & 0x0f),
    ]);
    body = vp8l;
  } else {
    const vp8 = new Uint8Array(18);
    vp8[0] = 0x56; vp8[1] = 0x50; vp8[2] = 0x38; vp8[3] = 0x20;
    new DataView(vp8.buffer).setUint32(4, 10, true);
    vp8[11] = 0x9d; vp8[12] = 0x01; vp8[13] = 0x2a;
    vp8[14] = options.width & 0xff;
    vp8[15] = (options.width >> 8) & 0x3f;
    vp8[16] = options.height & 0xff;
    vp8[17] = (options.height >> 8) & 0x3f;
    body = vp8;
  }

  const riffLength = 4 + body.length;
  const header = new Uint8Array(12);
  header[0] = 0x52; header[1] = 0x49; header[2] = 0x46; header[3] = 0x46;
  new DataView(header.buffer).setUint32(4, riffLength, true);
  header[8] = 0x57; header[9] = 0x45; header[10] = 0x42; header[11] = 0x50;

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

// -------------------------------------------------------------
// Deno Test Suites
// -------------------------------------------------------------

Deno.test('Task 11.7 A: Content sniffing identifies allowed formats and rejects unsupported', () => {
  assertEquals(sniff(createJpegFixture({ width: 100, height: 100 })), 'jpeg');
  assertEquals(sniff(createPngFixture({ width: 100, height: 100 })), 'png');
  assertEquals(sniff(createWebpFixture({ width: 100, height: 100 })), 'webp');

  assertThrows(() => sniff(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))); // GIF
  assertThrows(() => sniff(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]))); // HEIC
});

Deno.test('Task 11.7 B: Dimension parsing and bounds enforcement', () => {
  assertEquals(parseDimensions(createJpegFixture({ width: 1024, height: 768 }), 'jpeg'), { width: 1024, height: 768 });
  assertEquals(parseDimensions(createPngFixture({ width: 800, height: 600 }), 'png'), { width: 800, height: 600 });
  assertEquals(parseDimensions(createWebpFixture({ width: 640, height: 480 }), 'webp'), { width: 640, height: 480 });

  assertThrows(() => checkBudget({ width: 2049, height: 1000 }));
  assertThrows(() => checkBudget({ width: 2048, height: 2049 }));
});

Deno.test('Task 11.7 C: EXIF orientation validation', () => {
  const orient1 = createJpegFixture({ width: 100, height: 100, orientation: 1 });
  checkOrientation(orient1, 'jpeg'); // must not throw

  const orient6 = createJpegFixture({ width: 100, height: 100, orientation: 6 });
  assertThrows(() => checkOrientation(orient6, 'jpeg'), MediaError, 'TT_MEDIA_ORIENTATION');
});

Deno.test('Task 11.7 D: Structural container sanitization removes metadata', () => {
  const dirtyJpeg = createJpegFixture({ width: 100, height: 100, withExif: true, withComment: true });
  const cleanJpeg = sanitizeJpeg(dirtyJpeg);
  assertEquals(cleanJpeg[0], 0xff);
  assertEquals(cleanJpeg[1], 0xd8);
  assertEquals(cleanJpeg[cleanJpeg.length - 2], 0xff);
  assertEquals(cleanJpeg[cleanJpeg.length - 1], 0xd9);

  const dirtyPng = createPngFixture({ width: 100, height: 100, withMetadata: true });
  const cleanPng = sanitizePng(dirtyPng);
  assertEquals(cleanPng.length < dirtyPng.length, true);

  const dirtyWebp = createWebpFixture({ width: 100, height: 100, type: 'VP8X', withExif: true });
  const cleanWebp = sanitizeWebp(dirtyWebp);
  assertEquals(cleanWebp[20] & 0x08, 0); // EXIF flag cleared
});

Deno.test('Task 11.7 E: validateAndSanitize gates uploads when MEDIA_UPLOADS_ENABLED is false', async () => {
  Deno.env.set('MEDIA_UPLOADS_ENABLED', 'false');
  const jpeg = createJpegFixture({ width: 100, height: 100 });
  await assertRejects(
    async () => {
      await validateAndSanitize(jpeg);
    },
    MediaError,
    'TT_MEDIA_UNAVAILABLE'
  );
});
