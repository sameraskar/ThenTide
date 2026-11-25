import { describe, expect, it } from 'vitest';
import { durationCss, easingCss, easings, motion, MOTION_MAX_MS, MOTION_MIN_MS } from './motion';

describe('motion tokens (Req 18.22)', () => {
  it('declares exactly the four approved animations', () => {
    expect(Object.keys(motion).sort()).toEqual(['bridgeCompletion', 'openingUnfold', 'sealClosure', 'timelineNodeDrawIn']);
  });

  it('keeps every duration within 150 to 600 ms', () => {
    expect(MOTION_MIN_MS).toBe(150);
    expect(MOTION_MAX_MS).toBe(600);
    for (const token of Object.values(motion)) {
      expect(token.durationMs).toBeGreaterThanOrEqual(MOTION_MIN_MS);
      expect(token.durationMs).toBeLessThanOrEqual(MOTION_MAX_MS);
      expect(easings[token.easing]).toMatch(/^cubic-bezier\(/);
    }
  });

  it('formats CSS values', () => {
    expect(durationCss('bridgeCompletion')).toBe('400ms');
    expect(easingCss('openingUnfold')).toBe(easings.enter);
  });
});
