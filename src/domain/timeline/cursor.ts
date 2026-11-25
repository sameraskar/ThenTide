// Pure TypeScript keyset cursor encoder/decoder for duplicate-free pagination (Req 17.8, Property 28).
// Framework independent: no React, Next.js, DOM or Supabase imports.

import type { KeysetCursor } from './types';

/**
 * Encodes a timestamp and item ID into an opaque, URL-safe keyset pagination cursor.
 */
export function encodeCursor(timestamp: string, id: string): string {
  const payload = JSON.stringify({ t: timestamp, id });
  // Browser/Node safe base64
  if (typeof btoa === 'function') {
    return btoa(payload);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(payload, 'utf8').toString('base64');
  }
  return encodeURIComponent(payload);
}

/**
 * Decodes an opaque keyset cursor back into its timestamp and ID.
 * Returns null if the cursor is invalid or malformed.
 */
export function decodeCursor(cursor: string): KeysetCursor | null {
  try {
    let jsonStr: string;
    if (typeof atob === 'function') {
      jsonStr = atob(cursor);
    } else if (typeof Buffer !== 'undefined') {
      jsonStr = Buffer.from(cursor, 'base64').toString('utf8');
    } else {
      jsonStr = decodeURIComponent(cursor);
    }

    const parsed = JSON.parse(jsonStr) as { t?: unknown; id?: unknown };
    if (typeof parsed.t === 'string' && typeof parsed.id === 'string') {
      return { timestamp: parsed.t, id: parsed.id };
    }
    return null;
  } catch {
    return null;
  }
}
