// Breakpoint mapping (Req 18.14): sm 0 to 599, md 600 to 1023, lg 1024 and up.
// Also the smoke test for the Vitest `domain` project.
import { describe, expect, it } from 'vitest';
import { breakpointFor } from './breakpoints';

describe('breakpointFor', () => {
  it.each([
    [0, 'sm'],
    [599, 'sm'],
    [600, 'md'],
    [1023, 'md'],
    [1024, 'lg'],
  ] as const)('maps %i px to %s', (width, expected) => {
    expect(breakpointFor(width)).toBe(expected);
  });

  it('maps negative and non-finite widths to sm', () => {
    expect(breakpointFor(-1)).toBe('sm');
    expect(breakpointFor(Number.NaN)).toBe('sm');
    expect(breakpointFor(Number.POSITIVE_INFINITY)).toBe('sm');
  });
});
