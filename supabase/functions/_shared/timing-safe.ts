// supabase/functions/_shared/timing-safe.ts
// Constant-time string comparison using SHA-256 digest comparison (Req 21.3; design lines 465, 2788).
// Prevents timing attacks on secret headers for worker and keepalive endpoints.

/**
 * Compares two strings in constant time by comparing their SHA-256 digests byte-by-byte.
 * Returns true if and only if both strings are non-empty and strictly equal.
 */
export async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  if (!a || !b) {
    return false;
  }

  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);

  // Compute SHA-256 digests of both inputs
  const [aDigest, bDigest] = await Promise.all([
    crypto.subtle.digest('SHA-256', aBytes),
    crypto.subtle.digest('SHA-256', bBytes),
  ]);

  const aView = new Uint8Array(aDigest);
  const bView = new Uint8Array(bDigest);

  if (aView.length !== bView.length) {
    return false;
  }

  // Bitwise XOR accumulator for constant-time comparison
  let diff = 0;
  for (let i = 0; i < aView.length; i++) {
    diff |= aView[i]! ^ bView[i]!;
  }

  // Also verify original lengths match to guard against digest collisions
  const lengthDiff = aBytes.length ^ bBytes.length;

  return diff === 0 && lengthDiff === 0;
}
