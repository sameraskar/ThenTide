// Breakpoints (Req 18.14): sm 0 to 599, md 600 to 1023, lg 1024 and up.

export type Breakpoint = 'sm' | 'md' | 'lg';

export const breakpointMin = { sm: 0, md: 600, lg: 1024 } as const;

/** Pure: maps a viewport width in px to a breakpoint. Non-finite or negative widths map to 'sm'. */
export function breakpointFor(width: number): Breakpoint {
  if (!Number.isFinite(width) || width < breakpointMin.md) return 'sm';
  if (width < breakpointMin.lg) return 'md';
  return 'lg';
}
