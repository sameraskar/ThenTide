// Semantic roles: maps both palettes onto one role set used by components (design: Theme tokens module).
// Dark status roles reuse sageText (success), brass (warning) and coral (danger) per design.md;
// no colour outside tokens.ts is introduced. Every status must also carry a text label or icon (Req 18.20).
// Pure data. The explicit `.ts` extension lets scripts/generate-theme-css.ts import this module through
// Node type stripping (src/theme/package.json sets "type": "module"); the bundler resolves it unchanged.
import { dark, light, type ThemeName } from './tokens.ts';

export interface SemanticColors {
  bg: string;
  surface: string;
  /** Light: surfaceMuted. Dark: surfaceRaised. */
  surfaceAlt: string;
  text: string;
  textMuted: string;
  /** Fills, lines, nodes, icons. */
  accent: string;
  /** Accent used as text (>= 4.5:1 on permitted surfaces). */
  accentText: string;
  /** "Now" marks: fills, lines, icons. */
  now: string;
  /** "Now" as text. Light: forbidden on surfaceAlt (4.46:1). Dark: coral, background only. */
  nowText: string;
  future: string;
  border: string;
  /** Focus indicator, >= 3:1 against adjacent colours (Req 18.25). */
  focus: string;
  statusSuccess: string;
  statusWarning: string;
  statusDanger: string;
}

export const lightSemantic: SemanticColors = {
  bg: light.background,
  surface: light.surface,
  surfaceAlt: light.surfaceMuted,
  text: light.ink,
  textMuted: light.textMuted,
  accent: light.teal,
  accentText: light.tealText,
  now: light.ember,
  nowText: light.emberAccessible,
  future: light.brass,
  border: light.border,
  focus: light.tealText,
  statusSuccess: light.success,
  statusWarning: light.warning,
  statusDanger: light.danger,
};

export const darkSemantic: SemanticColors = {
  bg: dark.background,
  surface: dark.surface,
  surfaceAlt: dark.surfaceRaised,
  text: dark.text,
  textMuted: dark.textMuted,
  accent: dark.sage,
  accentText: dark.sageText,
  now: dark.coral,
  nowText: dark.coral,
  future: dark.brass,
  border: dark.border,
  focus: dark.sageText,
  statusSuccess: dark.sageText,
  statusWarning: dark.brass,
  statusDanger: dark.coral,
};

export const semantic: Record<ThemeName, SemanticColors> = {
  light: lightSemantic,
  dark: darkSemantic,
};

export type SemanticRole = keyof SemanticColors;

/** Roles permitted as text colour, for the lint/contrast tasks (3.6). */
export const TEXT_ROLES = ['text', 'textMuted', 'accentText', 'nowText'] as const satisfies readonly SemanticRole[];
