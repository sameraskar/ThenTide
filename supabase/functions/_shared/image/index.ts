// Unified Image Validation and Sanitization Module (Task 11.2, Req 4.8, 4.9, 4.10, 4.21, 4.25)
// Implementation of OD11 Alternative A: client re-encode, server decode-to-validate + structural sanitize.

import { decodeToValidate } from './codecs.ts';
import { checkBudget, parseDimensions } from './dimensions.ts';
import { checkOrientation } from './orientation.ts';
import { sanitize } from './sanitizer.ts';
import { sniff } from './sniffer.ts';
import {
  type Dimensions,
  type ImageKind,
  type MediaCode,
  MediaError,
  MIME_BY_KIND,
  type ValidationResult,
} from './types.ts';

export * from './types.ts';
export * from './sniffer.ts';
export * from './dimensions.ts';
export * from './orientation.ts';
export * from './sanitizer.ts';
export * from './codecs.ts';

export const MAX_MEDIA_BYTES = 3 * 1024 * 1024; // 3,145,728 bytes

async function sha256Hex(data: Uint8Array): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Validates and structurally sanitizes an uploaded image file.
 *
 * Sequence:
 * 1. Checks MEDIA_UPLOADS_ENABLED gate.
 * 2. Enforces 3 MB download/input ceiling.
 * 3. Sniffs magic bytes (JPEG/PNG/WebP only) and verifies declared MIME.
 * 4. Bounded header scan for width/height and checks 2048px/4.19MP budget.
 * 5. Verifies EXIF orientation is absent or 1 (TT_MEDIA_ORIENTATION).
 * 6. Decodes with WebAssembly decoder to validate pixel stream integrity.
 * 7. Verifies decoded dimensions match header dimensions.
 * 8. Structurally rewrites the container to drop all metadata (EXIF/XMP/IPTC/ICC/COM).
 * 9. Enforces 3 MB output ceiling and calculates SHA-256 checksum.
 */
export async function validateAndSanitize(
  bytes: Uint8Array,
  declaredMime?: string
): Promise<ValidationResult> {
  // 1. Gate: MEDIA_UPLOADS_ENABLED
  const uploadsEnabled = (Deno.env.get('MEDIA_UPLOADS_ENABLED') ?? 'false') === 'true';
  if (!uploadsEnabled) {
    throw new MediaError(
      'TT_MEDIA_UNAVAILABLE',
      'media uploads are currently disabled (MEDIA_UPLOADS_ENABLED is false)'
    );
  }

  // 2. Input size check
  if (!bytes || bytes.byteLength === 0) {
    throw new MediaError('TT_MEDIA_TYPE', 'empty image payload');
  }
  if (bytes.byteLength > MAX_MEDIA_BYTES) {
    throw new MediaError(
      'TT_MEDIA_TOO_LARGE',
      `image input size ${bytes.byteLength} exceeds maximum limit of ${MAX_MEDIA_BYTES} bytes (3 MB)`
    );
  }

  // 3. Content sniff
  const kind: ImageKind = sniff(bytes);
  const expectedMime = MIME_BY_KIND[kind];
  if (declaredMime !== undefined && declaredMime !== '' && declaredMime !== expectedMime) {
    throw new MediaError(
      'TT_MEDIA_TYPE',
      `declared MIME type '${declaredMime}' does not match content sniffed type '${expectedMime}'`
    );
  }

  // 4. Bounded header parse & budget check (max 2048 side, max 4,194,304 pixels)
  const headerDims: Dimensions = parseDimensions(bytes, kind);
  checkBudget(headerDims);

  // 5. EXIF orientation check (must be absent or 1)
  checkOrientation(bytes, kind);

  // 6. Decode to validate
  const decodedDims: Dimensions = await decodeToValidate(kind, bytes);

  // 7. Dimension consistency check
  if (
    decodedDims.width !== headerDims.width ||
    decodedDims.height !== headerDims.height
  ) {
    throw new MediaError(
      'TT_MEDIA_DIMENSIONS',
      `decoded dimensions (${decodedDims.width}x${decodedDims.height}) differ from header (${headerDims.width}x${headerDims.height})`
    );
  }

  // 8. Structural sanitization (no server re-encode)
  const sanitizedBytes: Uint8Array = sanitize(bytes, kind);

  // 9. Output size & checksum
  if (sanitizedBytes.byteLength > MAX_MEDIA_BYTES) {
    throw new MediaError(
      'TT_MEDIA_TOO_LARGE',
      `sanitized output size ${sanitizedBytes.byteLength} exceeds 3 MB limit`
    );
  }

  const checksumSha256 = await sha256Hex(sanitizedBytes);

  return {
    kind,
    mime: expectedMime,
    width: headerDims.width,
    height: headerDims.height,
    sizeBytes: sanitizedBytes.byteLength,
    sanitizedBytes,
    checksumSha256,
  };
}
