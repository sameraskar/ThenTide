// Magic-byte sniffer (Task 11.2, Req 4.21)
import { type ImageKind, MediaError } from './types.ts';

function ascii(b: Uint8Array, off: number, s: string): boolean {
  if (off + s.length > b.length) return false;
  for (let i = 0; i < s.length; i++) {
    if (b[off + i] !== s.charCodeAt(i)) return false;
  }
  return true;
}

/** Sniff real image format from magic bytes. Only JPEG, PNG, WebP allowed. */
export function sniff(b: Uint8Array): ImageKind {
  if (b.length === 0) {
    throw new MediaError('TT_MEDIA_TYPE', 'empty file');
  }

  // JPEG: FF D8 FF
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return 'jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    b.length >= 8 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    return 'png';
  }

  // WebP: RIFF....WEBP
  if (b.length >= 12 && ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) {
    return 'webp';
  }

  if (ascii(b, 0, 'GIF8')) {
    throw new MediaError('TT_MEDIA_TYPE', 'GIF format is not allowed');
  }

  if (b.length >= 12 && ascii(b, 4, 'ftyp')) {
    throw new MediaError('TT_MEDIA_TYPE', 'ISO-BMFF (HEIC/HEIF/AVIF) format is not allowed');
  }

  throw new MediaError('TT_MEDIA_TYPE', 'unrecognized or unsupported image file signature');
}
