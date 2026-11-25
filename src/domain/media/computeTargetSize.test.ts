import { describe, expect, it } from 'vitest';
import { computeTargetSize, MAX_IMAGE_SIDE } from './computeTargetSize';

describe('computeTargetSize unit tests', () => {
  it('returns original dimensions unchanged when both are <= 2048 (no upscaling)', () => {
    expect(computeTargetSize(100, 200)).toEqual({ width: 100, height: 200 });
    expect(computeTargetSize(1024, 768)).toEqual({ width: 1024, height: 768 });
    expect(computeTargetSize(2048, 2048)).toEqual({ width: 2048, height: 2048 });
    expect(computeTargetSize(2048, 1000)).toEqual({ width: 2048, height: 1000 });
    expect(computeTargetSize(1000, 2048)).toEqual({ width: 1000, height: 2048 });
  });

  it('caps longest side at 2048 px for images with longest side > 2048', () => {
    const wide = computeTargetSize(4096, 2048);
    expect(wide.width).toBe(2048);
    expect(wide.height).toBe(1024);

    const tall = computeTargetSize(2048, 4096);
    expect(tall.width).toBe(1024);
    expect(tall.height).toBe(2048);
  });

  it('preserves aspect ratio accurately', () => {
    const origW = 6000;
    const origH = 4000;
    const target = computeTargetSize(origW, origH);
    expect(target.width).toBe(2048);
    // 4000 * (2048 / 6000) = 1365.333 -> 1365
    expect(target.height).toBe(1365);
    const origRatio = origW / origH;
    const targetRatio = target.width / target.height;
    expect(Math.abs(origRatio - targetRatio)).toBeLessThan(0.01);
  });

  it('produces valid integer output dimensions', () => {
    const res = computeTargetSize(3457, 1923);
    expect(Number.isInteger(res.width)).toBe(true);
    expect(Number.isInteger(res.height)).toBe(true);
  });

  it('handles square inputs correctly', () => {
    expect(computeTargetSize(500, 500)).toEqual({ width: 500, height: 500 });
    expect(computeTargetSize(3000, 3000)).toEqual({ width: 2048, height: 2048 });
  });

  it('handles very wide (panoramic) inputs', () => {
    const pano = computeTargetSize(10000, 500);
    expect(pano.width).toBe(2048);
    // 500 * (2048 / 10000) = 102.4 -> 102
    expect(pano.height).toBe(102);
    expect(pano.width).toBeLessThanOrEqual(MAX_IMAGE_SIDE);
  });

  it('handles very tall (banner) inputs', () => {
    const banner = computeTargetSize(500, 10000);
    expect(banner.width).toBe(102);
    expect(banner.height).toBe(2048);
    expect(banner.height).toBeLessThanOrEqual(MAX_IMAGE_SIDE);
  });

  it('handles boundary value 1x1 and tiny dimensions', () => {
    expect(computeTargetSize(1, 1)).toEqual({ width: 1, height: 1 });
    expect(computeTargetSize(20000, 1)).toEqual({ width: 2048, height: 1 });
    expect(computeTargetSize(1, 20000)).toEqual({ width: 1, height: 2048 });
  });

  it('guarantees pixel count never exceeds 4,194,304 pixels', () => {
    const testCases: [number, number][] = [
      [2048, 2048],
      [4000, 4000],
      [10000, 10000],
      [20000, 20000],
      [20000, 500],
      [500, 20000],
      [3840, 2160],
    ];
    for (const [w, h] of testCases) {
      const { width, height } = computeTargetSize(w, h);
      expect(width * height).toBeLessThanOrEqual(4194304);
    }
  });

  it('throws Error for invalid, zero, negative, or non-finite dimensions', () => {
    expect(() => computeTargetSize(0, 100)).toThrow('Image dimensions must be positive finite numbers');
    expect(() => computeTargetSize(100, 0)).toThrow('Image dimensions must be positive finite numbers');
    expect(() => computeTargetSize(-10, 100)).toThrow('Image dimensions must be positive finite numbers');
    expect(() => computeTargetSize(100, -5)).toThrow('Image dimensions must be positive finite numbers');
    expect(() => computeTargetSize(NaN, 100)).toThrow('Image dimensions must be positive finite numbers');
    expect(() => computeTargetSize(100, NaN)).toThrow('Image dimensions must be positive finite numbers');
    expect(() => computeTargetSize(Infinity, 100)).toThrow('Image dimensions must be positive finite numbers');
    expect(() => computeTargetSize(100, Infinity)).toThrow('Image dimensions must be positive finite numbers');
    expect(() => computeTargetSize(-Infinity, 100)).toThrow('Image dimensions must be positive finite numbers');
    // @ts-expect-error testing malformed type input
    expect(() => computeTargetSize('100', 100)).toThrow('Image dimensions must be positive finite numbers');
  });

  it('respects custom maxSide parameter when provided', () => {
    const res = computeTargetSize(1000, 500, 800);
    expect(res).toEqual({ width: 800, height: 400 });
  });
});
