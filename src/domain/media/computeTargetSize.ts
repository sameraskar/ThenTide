// Domain logic for client image resizing (Task 11.5, Req 4.8)

export const MAX_IMAGE_SIDE = 2048;

export interface TargetSize {
  width: number;
  height: number;
}

/**
 * Computes scaled dimensions preserving aspect ratio such that the longest side
 * is at most `maxSide` (default 2048 px).
 * If both dimensions are already <= maxSide, original dimensions are returned unchanged.
 * Throws an Error for invalid, zero, negative, non-finite, or malformed inputs.
 */
export function computeTargetSize(
  width: number,
  height: number,
  maxSide = MAX_IMAGE_SIDE
): TargetSize {
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    typeof maxSide !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isFinite(maxSide) ||
    width <= 0 ||
    height <= 0 ||
    maxSide <= 0
  ) {
    throw new Error('Image dimensions must be positive finite numbers');
  }

  const longest = Math.max(width, height);
  if (longest <= maxSide) {
    return { width: Math.round(width), height: Math.round(height) };
  }

  const scale = maxSide / longest;
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  return {
    width: targetWidth,
    height: targetHeight,
  };
}
