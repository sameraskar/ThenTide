// Spacing, radii, borders and shadow tokens (Req 18.10, 18.11, 18.18).

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, '2xl': 24, '3xl': 32, '4xl': 40, '5xl': 56 } as const;
export type SpacingName = keyof typeof spacing;

/** Horizontal gutters: 16 on sm, 20 on md, centred column on lg (max 720). */
export const gutters = { sm: 16, md: 20, lg: 20 } as const;
export const MAX_COLUMN_WIDTH = 720;

/** All within 10 to 14 px (Req 18.10). */
export const radii = { card: 12, control: 10, chip: 14 } as const;

export const borderWidth = 1;

/** One shadow token: blur <= 12, opacity <= 0.12 (Req 18.10). */
export const shadow = { blur: 12, opacity: 0.08, offsetY: 2 } as const;

/** Minimum touch/click target (Req 18.9). */
export const MIN_TARGET = 44;
