// Palette tokens (Req 18.2, 18.3). The only module with colour literals; values equal
// .kiro/steering/design-system.md exactly (verified by scripts/check-token-values.ts).
// Pure data: no platform imports (design: Platform-specific file policy).

export const light = {
  background: '#F3F0E8',
  surface: '#FFFEFB',
  surfaceMuted: '#EAE6DC',
  ink: '#26302F',
  textMuted: '#6D746F',
  teal: '#55796E',
  tealText: '#405F56',
  ember: '#B96D52',
  emberAccessible: '#9F533D',
  brass: '#B5965D',
  border: '#DCD7CB',
  success: '#55796E',
  warning: '#A56E37',
  danger: '#A84E43',
} as const;

export const dark = {
  background: '#172629',
  surface: '#203538',
  surfaceRaised: '#263F42',
  text: '#F3F0E8',
  textMuted: '#C5C9BF',
  sage: '#638A81',
  sageText: '#91B2A7',
  coral: '#C97962',
  stone: '#B7BAA7',
  brass: '#B7A47B',
  border: '#3A5050',
} as const;

export const tokens = { light, dark } as const;

export type LightTokens = typeof light;
export type DarkTokens = typeof dark;
export type LightTokenName = keyof LightTokens;
export type DarkTokenName = keyof DarkTokens;
export type ThemeName = keyof typeof tokens;
export type Tokens = typeof tokens;
