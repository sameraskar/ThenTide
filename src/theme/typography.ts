// Typography tokens (Req 18.6, 18.7, 18.8). Family names and fallback stacks live in src/theme only.
// Pure data, framework-independent: no React, Next.js, DOM or platform imports, erasable TS syntax only
// (scripts/generate-theme-css.ts imports this file through Node type stripping).
// src/theme/fonts.ts (next/font/local) must repeat the variable names and fallbacks below as literals,
// because next/font only accepts static options; scripts/generate-theme-css.ts --check verifies they match.

export type FontFamilyKey = 'display' | 'sans' | 'mono';

/** Weights of the static TTFs shipped in assets/fonts (no other weight may be requested). */
export const fontWeights = {
  display: [400, 600],
  sans: [400, 600, 700],
  mono: [400, 500],
} as const satisfies Record<FontFamilyKey, readonly number[]>;

export type FontWeightFor<F extends FontFamilyKey> = (typeof fontWeights)[F][number];

/** Shipped families: Newsreader 72pt (display), Source Sans 3 (UI and body), IBM Plex Mono (dates, metadata). */
export const fontFamilyNames = {
  display: 'Newsreader',
  sans: 'Source Sans 3',
  mono: 'IBM Plex Mono',
} as const satisfies Record<FontFamilyKey, string>;

/** Fallback stacks used while a file loads or if it fails (display: "swap", Req 18.8). */
export const fontFallbacks = {
  display: ['Georgia', 'serif'],
  sans: ['system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
  mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
} as const satisfies Record<FontFamilyKey, readonly string[]>;

/**
 * CSS variables set by next/font on <html> (src/theme/fonts.ts). They are deliberately not named
 * --font-display/--font-sans/--font-mono: those names belong to the Tailwind theme in app/globals.css,
 * which maps --font-display -> var(--tt-font-display) -> var(--font-newsreader, <fallback>), so no
 * custom property references itself.
 */
export const fontVariables = {
  display: '--font-newsreader',
  sans: '--font-source-sans',
  mono: '--font-plex-mono',
} as const satisfies Record<FontFamilyKey, `--${string}`>;

export type TypeRole = 'display' | 'title' | 'heading' | 'body' | 'bodyStrong' | 'label' | 'meta';

export type TypeStyle = {
  [F in FontFamilyKey]: {
    family: F;
    /** px */
    size: number;
    /** px */
    lineHeight: number;
    weight: FontWeightFor<F>;
  };
}[FontFamilyKey];

export const MIN_BODY_FONT_SIZE = 16;

/** Type roles. Body text is at least 16 px (Req 18.6); `meta` is IBM Plex Mono for dates and metadata. */
export const typeScale = {
  display: { family: 'display', size: 36, lineHeight: 44, weight: 600 },
  title: { family: 'display', size: 30, lineHeight: 38, weight: 600 },
  heading: { family: 'display', size: 22, lineHeight: 30, weight: 600 },
  body: { family: 'sans', size: 16, lineHeight: 24, weight: 400 },
  bodyStrong: { family: 'sans', size: 16, lineHeight: 24, weight: 600 },
  label: { family: 'sans', size: 16, lineHeight: 20, weight: 600 },
  meta: { family: 'mono', size: 14, lineHeight: 20, weight: 400 },
} as const satisfies Record<TypeRole, TypeStyle>;

/** CSS font-family stack for a family key, e.g. `Georgia, serif`. Names with spaces are quoted. */
export function fallbackStack(family: FontFamilyKey): string {
  return fontFallbacks[family].map((name) => (/\s/.test(name) ? `'${name}'` : name)).join(', ');
}
