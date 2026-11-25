// Shared image types and errors (Task 11.2, Req 4.8, 4.9, 4.10, 4.21)

export type ImageKind = 'jpeg' | 'png' | 'webp';

export type MediaCode =
  | 'TT_MEDIA_TYPE'
  | 'TT_MEDIA_SIZE'
  | 'TT_MEDIA_TOO_LARGE'
  | 'TT_MEDIA_DIMENSIONS'
  | 'TT_MEDIA_ORIENTATION'
  | 'TT_MEDIA_UNAVAILABLE'
  | 'TT_VALIDATION';

export class MediaError extends Error {
  constructor(public code: MediaCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'MediaError';
  }
}

export const MIME_BY_KIND: Record<ImageKind, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export const KIND_BY_MIME: Record<string, ImageKind> = {
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export interface Dimensions {
  width: number;
  height: number;
}

export interface ValidationResult {
  kind: ImageKind;
  mime: string;
  width: number;
  height: number;
  sizeBytes: number;
  sanitizedBytes: Uint8Array;
  checksumSha256: string;
}
