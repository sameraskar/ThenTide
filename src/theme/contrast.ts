// Contrast verification (task 3.6; Req 18.5, 18.25; design: "Contrast verification").
// WCAG 2.x relative luminance and contrast ratio over the semantic roles, plus the declared table of
// permitted text/focus pairings. Pure data and arithmetic: no React, Next.js, DOM or Supabase imports.
// The explicit `.ts` extensions match semantic.ts (Node type stripping for scripts/generate-theme-css.ts).
import { semantic, type SemanticRole } from './semantic.ts';
import type { ThemeName } from './tokens.ts';

/** WCAG 2.x minimum for normal-size text (Req 18.5). */
export const MIN_TEXT_CONTRAST = 4.5;
/** WCAG 2.x minimum for a focus indicator against adjacent colours (Req 18.25). */
export const MIN_FOCUS_CONTRAST = 3;

const HEX_RE = /^#([0-9a-fA-F]{6})$/;

/** Parses `#RRGGBB` into 0-255 channels. Throws on any other format. */
export function parseHex(hex: string): readonly [number, number, number] {
  const m = HEX_RE.exec(hex);
  if (!m) throw new Error(`contrast: expected #RRGGBB, got ${JSON.stringify(hex)}`);
  const n = Number.parseInt(m[1]!, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/** sRGB channel (0-255) to linear light, WCAG 2.x definition (threshold 0.04045). */
function linearize(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Relative luminance in [0, 1] of a `#RRGGBB` colour. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/** Contrast ratio in [1, 21]; symmetric in its arguments. */
export function contrastRatio(fg: string, bg: string): number {
  const a = relativeLuminance(fg);
  const b = relativeLuminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export type SurfaceRole = Extract<SemanticRole, 'bg' | 'surface' | 'surfaceAlt'>;
export type PairKind = 'text' | 'focus';

export interface ContrastPair {
  theme: ThemeName;
  /** Foreground role (text colour or focus ring). */
  fg: SemanticRole;
  /** Background role the foreground is displayed on or adjacent to. Light surfaceAlt = surfaceMuted, dark = surfaceRaised. */
  bg: SurfaceRole;
  kind: PairKind;
  /** Minimum ratio for a permitted pair. */
  min: number;
}

const text = (theme: ThemeName, fg: SemanticRole, bg: SurfaceRole): ContrastPair => ({
  theme,
  fg,
  bg,
  kind: 'text',
  min: MIN_TEXT_CONTRAST,
});
const focus = (theme: ThemeName, bg: SurfaceRole): ContrastPair => ({
  theme,
  fg: 'focus',
  bg,
  kind: 'focus',
  min: MIN_FOCUS_CONTRAST,
});

/**
 * Every per-theme text-role/background and focus/background combination that reaches its minimum.
 * Light: text (ink), textMuted (surface only), accentText (tealText), nowText (emberAccessible, bg and surface).
 * Dark: text, textMuted, accentText (sageText), nowText (coral, dark background only).
 * Components follow the stricter, theme-independent TEXT_UTILITY_RULES below.
 */
export const TEXT_PAIRS: readonly ContrastPair[] = [
  text('light', 'text', 'bg'),
  text('light', 'text', 'surface'),
  text('light', 'text', 'surfaceAlt'),
  text('light', 'textMuted', 'surface'),
  text('light', 'accentText', 'bg'),
  text('light', 'accentText', 'surface'),
  text('light', 'accentText', 'surfaceAlt'),
  text('light', 'nowText', 'bg'),
  text('light', 'nowText', 'surface'),
  focus('light', 'bg'),
  focus('light', 'surface'),
  focus('light', 'surfaceAlt'),
  text('dark', 'text', 'bg'),
  text('dark', 'text', 'surface'),
  text('dark', 'text', 'surfaceAlt'),
  text('dark', 'textMuted', 'bg'),
  text('dark', 'textMuted', 'surface'),
  text('dark', 'textMuted', 'surfaceAlt'),
  text('dark', 'accentText', 'bg'),
  text('dark', 'accentText', 'surface'),
  text('dark', 'accentText', 'surfaceAlt'),
  text('dark', 'nowText', 'bg'),
  focus('dark', 'bg'),
  focus('dark', 'surface'),
  focus('dark', 'surfaceAlt'),
];

export interface ForbiddenPair {
  theme: ThemeName;
  fg: SemanticRole;
  bg: SurfaceRole;
  /** Ratio stated in design.md "Contrast verification", rounded to 2 decimals. */
  designRatio: number;
  reason: string;
}

/**
 * Text pairings the design forbids because they fall below 4.5:1. The hex tokens are owner-locked, so
 * these are enforced as usage rules (TEXT_UTILITY_RULES, scripts/check-tokens.ts) instead of colour changes.
 */
export const FORBIDDEN_PAIRS: readonly ForbiddenPair[] = [
  {
    theme: 'light',
    fg: 'textMuted',
    bg: 'bg',
    designRatio: 4.21,
    reason: 'secondary text #6D746F on page background #F3F0E8; use body text (ink) on the page, textMuted only on surface',
  },
  {
    theme: 'light',
    fg: 'textMuted',
    bg: 'surfaceAlt',
    designRatio: 3.85,
    reason: 'secondary text #6D746F on muted surface #EAE6DC; use body text (ink) on muted surfaces',
  },
  {
    theme: 'light',
    fg: 'nowText',
    bg: 'surfaceAlt',
    designRatio: 4.46,
    reason: 'accessible ember #9F533D on muted surface #EAE6DC; use ink for text, ember only for non-text marks',
  },
  {
    theme: 'dark',
    fg: 'nowText',
    bg: 'surface',
    designRatio: 3.93,
    reason: 'coral #C97962 is text-safe on dark background only; marks elsewhere',
  },
  {
    theme: 'dark',
    fg: 'nowText',
    bg: 'surfaceAlt',
    designRatio: 3.42,
    reason: 'coral #C97962 is text-safe on dark background only; marks elsewhere',
  },
];

export const SURFACE_ROLES = ['bg', 'surface', 'surfaceAlt'] as const satisfies readonly SurfaceRole[];

/** Tailwind background utility of each surface role (app/globals.css @theme mapping). */
export const SURFACE_UTILITY: Readonly<Record<SurfaceRole, string>> = {
  bg: 'bg-bg',
  surface: 'bg-surface',
  surfaceAlt: 'bg-surface-alt',
};

export interface TextUtilityRule {
  role: Extract<SemanticRole, 'text' | 'textMuted' | 'accentText' | 'nowText'>;
  /** Tailwind text-colour utility of the role. */
  utility: string;
  /** Surfaces where the role passes 4.5:1 in BOTH themes. */
  allowedOn: readonly SurfaceRole[];
  /** Surfaces where the role fails 4.5:1 in at least one theme. */
  forbiddenOn: readonly SurfaceRole[];
}

/**
 * Theme-independent usage rules: a utility on an allowed surface passes in light and dark, so a theme
 * switch cannot break it. scripts/check-tokens.ts rejects each forbidden combination in one literal.
 *   text-text-muted  only on bg-surface (light 4.76, dark 7.67)
 *   text-now-text    only on bg-bg      (light 4.88, dark 4.75)
 */
export const TEXT_UTILITY_RULES: readonly TextUtilityRule[] = [
  { role: 'text', utility: 'text-text', allowedOn: SURFACE_ROLES, forbiddenOn: [] },
  { role: 'accentText', utility: 'text-accent-text', allowedOn: SURFACE_ROLES, forbiddenOn: [] },
  { role: 'textMuted', utility: 'text-text-muted', allowedOn: ['surface'], forbiddenOn: ['bg', 'surfaceAlt'] },
  { role: 'nowText', utility: 'text-now-text', allowedOn: ['bg'], forbiddenOn: ['surface', 'surfaceAlt'] },
];

export interface ResolvedPair {
  label: string;
  fgHex: string;
  bgHex: string;
  ratio: number;
}

/** Resolves a pair's roles to hex values through the semantic palette and computes the ratio. */
export function resolvePair(pair: { theme: ThemeName; fg: SemanticRole; bg: SurfaceRole }): ResolvedPair {
  const palette = semantic[pair.theme];
  const fgHex = palette[pair.fg];
  const bgHex = palette[pair.bg];
  return {
    label: `${pair.theme} ${pair.fg} ${fgHex} on ${pair.bg} ${bgHex}`,
    fgHex,
    bgHex,
    ratio: contrastRatio(fgHex, bgHex),
  };
}
