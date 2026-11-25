// Motion tokens (Req 18.21, 18.22; design "Motion and reduced motion"). Pure data.
// Only the four approved animations exist, each 150 to 600 ms. Components apply them through
// Tailwind `motion-safe:` (CSS) or `useReducedMotion()` (JavaScript-driven transitions), so under
// `prefers-reduced-motion: reduce` elements render directly in their end state. app/globals.css also
// disables every animation and transition under reduced motion as a backstop.

export const MOTION_MIN_MS = 150;
export const MOTION_MAX_MS = 600;

/** CSS easing curves. */
export const easings = {
  /** Elements settling into place (draw-in, unfold). */
  enter: 'cubic-bezier(0.2, 0, 0, 1)',
  /** Symmetric state change (seal closure, bridge completion). */
  standard: 'cubic-bezier(0.4, 0, 0.2, 1)',
} as const;
export type EasingName = keyof typeof easings;

export interface MotionToken {
  readonly durationMs: number;
  readonly easing: EasingName;
}

/** The approved animations (Req 18.22). Adding one here requires a requirements change. */
export const motion = {
  timelineNodeDrawIn: { durationMs: 300, easing: 'enter' },
  sealClosure: { durationMs: 450, easing: 'standard' },
  bridgeCompletion: { durationMs: 400, easing: 'standard' },
  openingUnfold: { durationMs: 600, easing: 'enter' },
} as const satisfies Record<string, MotionToken>;
export type MotionName = keyof typeof motion;

/** CSS `transition-duration` / `animation-duration` value for a motion token, e.g. "400ms". */
export function durationCss(name: MotionName): string {
  return `${motion[name].durationMs}ms`;
}

/** CSS timing-function value for a motion token. */
export function easingCss(name: MotionName): string {
  return easings[motion[name].easing];
}
